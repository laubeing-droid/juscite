"""zxfw 直接 API 下载 Mixin"""

from __future__ import annotations

import json
import logging
import re
import time
from pathlib import Path
from typing import Any, Final
from urllib.parse import parse_qs, urlparse

from . import _http as httpx
from . import runtime
from .runtime import default_storage

from .errors import (
    ZXFW_API_ERROR,
    ZXFW_FILE_DOWNLOAD_FAILED,
    ZXFW_LINK_INVALID,
    ZXFW_NO_DOCUMENTS,
    ZXFW_TRANSPORT_ERROR,
    ZXFW_URL_PARAMS_MISSING,
    CourtDocumentDownloadError,
)

logger = logging.getLogger("apps.automation")

# 一张网前端与接口同源，列表接口 / 文件下载 / 签收确认共用同一套浏览器头。
# 抽成常量是因为文件 GET 以前完全裸奔（不带任何头），与列表接口不一致，
# 两处各写一份又必然漂移。GET 下载也带着 Content-Type：
# 服务端不解析 GET 请求体，带上无副作用，胜过再分出一套头。
_ZXFW_BROWSER_HEADERS: Final[dict[str, str]] = {
    "Accept": "*/*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "Connection": "keep-alive",
    "Content-Type": "application/json",
    "DNT": "1",
    "Origin": "https://zxfw.court.gov.cn",
    "Referer": "https://zxfw.court.gov.cn/zxfw/",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
        " AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36"
    ),
}

# 一条送达链接必须带的三个参数（缺任意一个就没法走直连 API）
_ZXFW_URL_PARAM_NAMES: Final[tuple[str, str, str]] = ("sdbh", "qdbh", "sdsin")

_FAILED_DETAILS_PREVIEW_COUNT = 3
_FAILED_DETAILS_PREVIEW_CHARS = 200


def _parse_zxfw_url_params(url: str) -> dict[str, str]:
    """解析链接里的 sdbh/qdbh/sdsin，只返回确实带值的参数（缺的不出现在结果里）。"""
    parsed_url = urlparse(url)
    query_part = parsed_url.query if parsed_url.query else parsed_url.fragment
    if "?" in query_part:
        query_part = query_part.split("?", 1)[1]
    params = parse_qs(query_part)
    return {name: values[0] for name in _ZXFW_URL_PARAM_NAMES if (values := params.get(name)) and values[0]}


def _missing_url_param_names(url: str) -> list[str]:
    """返回链接里缺失的必需参数名（只给名字，不带值——错误 detail 不该带链接参数值）。"""
    try:
        present = _parse_zxfw_url_params(url)
    except ValueError:
        # 链接本身畸形（比如 netloc 里的 [] 不配对）时按「一个都没解析出来」处理
        return list(_ZXFW_URL_PARAM_NAMES)
    return [name for name in _ZXFW_URL_PARAM_NAMES if name not in present]


def _summarize_failed_details(failed_details: list[dict[str, str]]) -> str:
    """把前 3 条失败原因压成一句（整体截断到 ~200 字），用于错误 detail。"""
    preview = "；".join(f"{item['name']}: {item['error']}" for item in failed_details[:_FAILED_DETAILS_PREVIEW_COUNT])
    if len(preview) <= _FAILED_DETAILS_PREVIEW_CHARS:
        return preview
    return f"{preview[:_FAILED_DETAILS_PREVIEW_CHARS]}…"


class ZxfwDirectApiMixin:  # pragma: no cover
    """直接调用 API 下载文书（无需浏览器）"""

    def _extract_url_params(self, url: str) -> dict[str, str] | None:  # pragma: no cover
        """从 URL 中提取 sdbh, qdbh, sdsin 参数"""
        try:
            params = _parse_zxfw_url_params(url)
        except ValueError as e:
            logger.error("解析 URL 参数失败: %s", e)
            return None
        if len(params) == len(_ZXFW_URL_PARAM_NAMES):
            logger.info(
                "提取 URL 参数成功: sdbh=%s, qdbh=%s, sdsin=%s", params["sdbh"], params["qdbh"], params["sdsin"]
            )
            return params
        logger.warning("URL 参数不完整，缺少: %s", ", ".join(_missing_url_param_names(url)))
        return None

    # 列表接口对新生成的送达首次请求可能极慢（实测超 30s，之后 <1s），保留单次
    # 30s 超时但做运行内重试，避免偶发慢响应直接判死并落入浏览器降级
    _LIST_API_TIMEOUT_S = 30.0
    _LIST_API_ATTEMPTS = 3
    _LIST_API_RETRY_DELAYS_S = (3.0, 8.0)

    def _fetch_documents_via_direct_api(self, params: dict[str, str]) -> list[dict[str, Any]]:  # pragma: no cover
        """直接调用法院 API 获取文书列表（无需浏览器，含运行内重试）"""
        from ._http import court_client

        api_url = "https://zxfw.court.gov.cn/yzw/yzw-zxfw-sdfw/api/v1/sdfw/getWsListBySdbhNew"
        payload = {"sdbh": params.get("sdbh"), "qdbh": params.get("qdbh"), "sdsin": params.get("sdsin")}
        logger.info("直接调用 API: %s, payload: %s", api_url, payload)
        last_error: Exception | None = None
        api_data: dict[str, Any] | None = None
        for attempt in range(1, self._LIST_API_ATTEMPTS + 1):
            start_time = time.time()
            try:
                with court_client(headers=_ZXFW_BROWSER_HEADERS, timeout=self._LIST_API_TIMEOUT_S) as client:
                    response = client.post(api_url, json=payload)
                    response.raise_for_status()
                    try:
                        api_data = response.json()
                    except json.JSONDecodeError as exc:
                        # 服务端回了非 JSON（网关错误页等）：属于 API 层答复，重试无益
                        raise CourtDocumentDownloadError(
                            ZXFW_API_ERROR,
                            f"API 响应不是合法 JSON: {exc}",
                            retriable=True,
                            degradable=False,
                            context={
                                "content_type": response.headers.get("content-type", ""),
                                "status_code": response.status_code,
                            },
                        ) from exc
                response_time = (time.time() - start_time) * 1000
                logger.info(
                    "API 响应成功",
                    extra={
                        "operation_type": "direct_api_response",
                        "timestamp": time.time(),
                        "status_code": response.status_code,
                        "response_time_ms": response_time,
                        "attempt": attempt,
                    },
                )
                break
            # 只重试网络/协议层失败：httpx.HTTPError 覆盖连接、超时与 HTTP 状态错误，
            # 内置 TimeoutError 覆盖 socket / 线程池超时（不经 httpx 包装的那类）
            except (httpx.HTTPError, TimeoutError) as e:
                last_error = e
                if attempt < self._LIST_API_ATTEMPTS:
                    delay = self._LIST_API_RETRY_DELAYS_S[min(attempt - 1, len(self._LIST_API_RETRY_DELAYS_S) - 1)]
                    logger.warning(
                        "直接 API 第 %s/%s 次调用失败(%s: %s)，%.1f 秒后重试",
                        attempt,
                        self._LIST_API_ATTEMPTS,
                        type(e).__name__,
                        e,
                        delay,
                    )
                    time.sleep(delay)
        if api_data is None:
            raise CourtDocumentDownloadError(
                ZXFW_TRANSPORT_ERROR,
                f"直接 API 连续 {self._LIST_API_ATTEMPTS} 次调用失败: {type(last_error).__name__}: {last_error}",
                retriable=True,
                degradable=True,
                context={"attempts": self._LIST_API_ATTEMPTS, "last_error_type": type(last_error).__name__},
            )
        # 先做类型防护：响应是 list / 字符串时 .get() 会抛 AttributeError，把真因洗成解析崩溃
        if not isinstance(api_data, dict):
            raise CourtDocumentDownloadError(
                ZXFW_API_ERROR,
                f"API 响应不是预期对象: {type(api_data).__name__}",
                retriable=True,
                degradable=False,
            )
        if api_data.get("code") != 200:
            code = api_data.get("code")
            msg = api_data.get("msg")
            if code == 401:
                raise CourtDocumentDownloadError(
                    ZXFW_LINK_INVALID,
                    f"API 拒绝该链接参数: code={code}, msg={msg}。"
                    "链接参数可能已失效：该送达可能已在别处签收或链接已过期",
                    retriable=False,
                    degradable=False,
                    context={"code": code, "msg": msg},
                )
            raise CourtDocumentDownloadError(
                ZXFW_API_ERROR,
                f"API 返回业务错误: code={code}, msg={msg}",
                retriable=True,
                degradable=False,
                context={"code": code, "msg": msg},
            )
        documents = api_data.get("data", [])
        if not isinstance(documents, list):
            raise CourtDocumentDownloadError(
                ZXFW_API_ERROR,
                f"API 响应 data 字段格式错误: {type(documents).__name__}",
                retriable=True,
                degradable=False,
            )
        logger.info("直接 API 获取到 %s 个文书", len(documents))
        return documents

    def _download_document_directly(  # pragma: no cover
        self, document_data: dict[str, Any], download_dir: Path, download_timeout: int = 60000
    ) -> tuple[bool, str | None, str | None]:
        """直接下载文书文件，返回 (成功标志, 文件路径, 错误信息)"""
        start_time = time.time()
        try:
            url = document_data.get("wjlj")
            if not url:
                error_msg = "文书数据中缺少下载链接 (wjlj)"
                logger.error(
                    error_msg,
                    extra={
                        "operation_type": "download_document_direct",
                        "timestamp": time.time(),
                        "document_data": document_data,
                    },
                )
                return False, None, error_msg
            filename_base = re.sub(r'[<>:"/\\|?*]', "_", document_data.get("c_wsmc", "document"))
            file_extension = document_data.get("c_wjgs", "pdf")
            filename = f"{filename_base}.{file_extension}"
            filepath = download_dir / filename
            logger.info(
                "开始直接下载文书",
                extra={
                    "operation_type": "download_document_direct_start",
                    "timestamp": time.time(),
                    "url": url,
                    "file_name": filename,
                },
            )
            try:
                from ._http import court_client

                with court_client(
                    headers=_ZXFW_BROWSER_HEADERS, timeout=download_timeout / 1000.0, follow_redirects=True
                ) as client:
                    response = client.get(url)
                    response.raise_for_status()
                    rel_path = filepath.relative_to(runtime.media_root()).as_posix()
                    saved_name = default_storage.save(rel_path, response.content)
                    saved_path = runtime.media_root() / saved_name
                file_size = default_storage.size(saved_name)
                download_time = (time.time() - start_time) * 1000
                logger.info(
                    "文书下载成功",
                    extra={
                        "operation_type": "download_document_direct_success",
                        "timestamp": time.time(),
                        "file_name": filename,
                        "file_size": file_size,
                        "download_time_ms": download_time,
                    },
                )
                return True, str(saved_path), None
            except Exception as e:
                error_msg = f"下载失败: {e!s}"
                logger.exception(
                    error_msg,
                    extra={
                        "operation_type": "download_document_direct_failed",
                        "timestamp": time.time(),
                        "url": url,
                        "file_name": filename,
                        "download_time_ms": (time.time() - start_time) * 1000,
                    },
                )
                return False, None, error_msg
        except Exception as e:
            error_msg = f"处理下载请求失败: {e!s}"
            logger.exception(
                error_msg, extra={"operation_type": "download_document_direct_error", "timestamp": time.time()}
            )
            return False, None, error_msg

    def _confirm_receipt_via_direct_api(self, params: dict[str, str]) -> dict[str, Any]:  # pragma: no cover
        """独立用户签收动作：向一张网发送一次签收确认（updateSdxxBySdzt）。

        由用户明确触发的 confirm_receipt 动作调用；普通下载批处理绝不调用本方法。
        未知响应（超时/网络错/非 200 HTTP/非 JSON）返回 status='unknown'，绝不自动重发；
        服务端明确业务码非 200 返回 status='rejected'；code=200 返回 status='confirmed'。
        """
        from ._http import court_client

        api_url = "https://zxfw.court.gov.cn/yzw/yzw-zxfw-sdfw/api/v1/sdfw/updateSdxxBySdzt"
        payload = {"sdbh": params.get("sdbh"), "qdbh": params.get("qdbh"), "sdsin": params.get("sdsin")}
        logger.info("发送签收确认（用户独立动作）: %s, payload: %s", api_url, payload)
        try:
            with court_client(headers=_ZXFW_BROWSER_HEADERS, timeout=30.0) as client:
                resp = client.post(api_url, json=payload)
            if resp.status_code != 200:
                return {"status": "unknown", "httpStatus": resp.status_code,
                        "message": f"签收响应 HTTP {resp.status_code}，结果未知，请人工核对后决定是否重试"}
            try:
                data = resp.json()
            except Exception:
                return {"status": "unknown", "httpStatus": resp.status_code,
                        "message": "签收响应不是合法 JSON，结果未知，请人工核对后决定是否重试"}
            code = data.get("code") if isinstance(data, dict) else None
            if code == 200:
                logger.info("签收确认成功", extra={"operation_type": "confirm_receipt_success"})
                return {"status": "confirmed", "responseCode": 200, "message": "签收确认已受理（法院端查收记录以官方页面为准）"}
            logger.warning("签收确认返回非成功码", extra={"code": code})
            return {"status": "rejected", "responseCode": code,
                    "message": f"签收确认返回非成功码: code={code}, msg={data.get('msg') if isinstance(data, dict) else None}"}
        except Exception as exc:
            logger.warning("签收确认响应未知（不自动重发）: %s", exc)
            return {"status": "unknown", "message": f"签收确认响应未知（{type(exc).__name__}: {exc}），不自动重发；请人工核对"}

    def _download_via_direct_api(self, url: str, download_dir: Path) -> dict[str, Any]:  # pragma: no cover
        """通过直接调用 API 下载文书（无需浏览器，速度最快）。

        P05-W59 薄适配：
        - 不再在下载前调用 updateSdxxBySdzt（签收改为独立用户动作 confirm_receipt）；
        - 已成功且 FID 落盘的远端文书（runtime.skip_remote_ids）跳过文件下载；
        - 逐文书 FID 登记；DB/登记失败按真实失败回报，不是完整归档成功。
        """
        params = self._extract_url_params(url)
        if not params:
            # 缺参数时页面本身可能仍能打开，所以 degradable=True（值得试浏览器）
            raise CourtDocumentDownloadError(
                ZXFW_URL_PARAMS_MISSING,
                f"链接缺少必需参数: {', '.join(_missing_url_param_names(url))}",
                retriable=False,
                degradable=True,
            )
        documents = self._fetch_documents_via_direct_api(params)
        if len(documents) == 0:
            raise CourtDocumentDownloadError(
                ZXFW_NO_DOCUMENTS,
                "API 返回的文书列表为空，可能尚未生成，可稍后重试",
                retriable=True,
                degradable=False,
            )
        logger.info("直接 API 获取到 %s 个文书,开始下载", len(documents))
        skip_ids = runtime.skip_remote_ids()
        skipped: list[dict[str, Any]] = []
        documents_with_results: list[tuple[dict[str, Any], tuple[bool, str | None, str | None]]] = []
        raw_downloaded = 0
        for i, document_data in enumerate(documents, 1):
            name = str(document_data.get("c_wsmc") or "未命名文书")
            remote_id = runtime.remote_id_of(document_data, fallback=f"{name}#{i}")
            if remote_id and remote_id in skip_ids:
                skipped.append({"remoteId": remote_id, "name": name})
                continue
            logger.info("下载第 %s/%s 个文书: %s", i, len(documents), name)
            download_result = self._download_document_directly(
                document_data=document_data, download_dir=download_dir, download_timeout=60000
            )
            success, filepath, _ = download_result
            if success:
                raw_downloaded += 1
            documents_with_results.append((document_data, download_result))
            if i < len(documents):
                import random

                runtime.sleep_seconds(random.uniform(0.5, 1.5))
        db_save_result = self._save_documents_batch(documents_with_results)  # type: ignore
        records = self.document_service.export_records()
        registered = [row for row in records if row.get("downloadStatus") == "success" and row.get("fid")]
        failed_details = [
            {"name": str(row.get("name") or "未命名文书"), "error": row.get("error") or "未知错误",
             "remoteId": row.get("remoteId") or ""}
            for row in records if row.get("downloadStatus") != "success"
        ]
        success_count = len(registered)
        failed_count = len(failed_details)
        downloaded_files = [row["fid"] for row in registered]
        logger.info(
            "直接 API 方式下载完成",
            extra={
                "operation_type": "direct_api_download_summary",
                "timestamp": time.time(),
                "total_count": len(documents),
                "success_count": success_count,
                "failed_count": failed_count,
            },
        )
        if success_count == 0 and raw_downloaded == 0 and not skipped:
            # 列表拿到了但一个文件都没落盘：浏览器可能换得到文件，值得降级再试
            raise CourtDocumentDownloadError(
                ZXFW_FILE_DOWNLOAD_FAILED,
                f"{len(documents)} 份文书文件全部下载失败，前 {min(len(failed_details), _FAILED_DETAILS_PREVIEW_COUNT)} 条原因: "
                f"{_summarize_failed_details(failed_details)}",
                retriable=True,
                degradable=True,
                context={
                    "document_count": len(documents),
                    "failed_count": failed_count,
                    "db_save_result": db_save_result,
                },
            )
        if success_count == 0 and raw_downloaded > 0:
            # 文件已下载但登记全部失败：不是完整归档成功，不降级浏览器
            raise CourtDocumentDownloadError(
                ZXFW_FILE_DOWNLOAD_FAILED,
                f"{len(documents)} 份文书文件已下载但登记全部失败，前 {min(len(failed_details), _FAILED_DETAILS_PREVIEW_COUNT)} 条原因: "
                f"{_summarize_failed_details(failed_details)}",
                retriable=True,
                degradable=False,
                context={
                    "document_count": len(documents),
                    "failed_count": failed_count,
                    "db_save_result": db_save_result,
                },
            )
        status = "completed" if failed_count == 0 else ("partial" if success_count > 0 else "failed")
        return {
            "source": "zxfw.court.gov.cn",
            "method": "direct_api",
            "status": status,
            "document_count": len(documents),
            "downloaded_count": raw_downloaded,
            "registered_count": success_count,
            "failed_count": failed_count,
            "skipped_count": len(skipped),
            "files": downloaded_files,
            "skipped": skipped,
            "failed_details": failed_details,
            "documents": records,
            "summary": {"total": len(documents), "success": success_count, "failed": failed_count, "skipped": len(skipped)},
            "db_save_result": db_save_result,
            "message": f"直接 API 方式:成功登记 {success_count}/{len(documents)} 份文书"
                       + (f"，跳过已成功 {len(skipped)} 份" if skipped else "")
                       + (f"，失败 {failed_count} 份" if failed_count else ""),
        }
