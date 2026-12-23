"""
湖北电子送达平台 (dzsd.hbfy.gov.cn) 文书下载爬虫

支持两种链路：
1) 免账号短信链接: /hb/msg=...
2) 账号密码入口: /sfsddz（HTTP 优先）
"""

from __future__ import annotations

import base64
import logging
import re
import time
from pathlib import Path
from typing import Any

from . import _http as httpx
from . import runtime
from ._http import court_client
from .base_court_scraper import as_sync_page
from .daolv_sifa_songda_scraper import DaolvSifaSongdaScraper
from .errors import CAPTCHA_REQUIRED, CourtDocumentDownloadError
from .runtime import BrowserInstallError, ContentFile, browser_binary_available, default_storage

logger = logging.getLogger("apps.automation")


class HbfyCourtScraper(DaolvSifaSongdaScraper):  # pragma: no cover
    """湖北电子送达爬虫"""

    # 账号模式（/sfsddz）与免账号 HTTP 分支全程只用 httpx（验证码走 OCR + 前端哈希，
    # 纯 HTTP 即可复现），不需要在任务开始前预建浏览器；只有免账号 HTTP 分支
    # 拿不到文书、降级 Playwright 时才按需懒建（见 _ensure_browser_context）。
    requires_browser = False

    # ── 道律平台域名配置 ────────────────────────────────────────
    _DOMAIN = "dzsd.hbfy.gov.cn"
    _LOGIN_PAGE_URL = "http://dzsd.hbfy.gov.cn/sfsddz"
    _CAPTCHA_IMAGE_URL = "http://dzsd.hbfy.gov.cn:80/deli/images/yanz.png"
    _CAPTCHA_CHECK_URL = "http://dzsd.hbfy.gov.cn:80/deli/deli-login!checkyzmAjaxp.action"
    _LOGIN_URL = "http://dzsd.hbfy.gov.cn:80/deli/easy-login!dologinAjax.action"
    _MAIN_URL = "http://dzsd.hbfy.gov.cn:80/deli/login!main.action"
    _LIST_URLS = (
        "http://dzsd.hbfy.gov.cn:80/deli/TdeliPubRecord/tdelipubrecord!todoList.action",
        "http://dzsd.hbfy.gov.cn:80/deli/TdeliPubRecord/tdelipubrecord!doneList.action",
        "http://dzsd.hbfy.gov.cn:80/deli/TdeliPubRecord/tdelipubrecord!expiredList.action",
    )
    _PASSWORD_PATTERN = re.compile(r"默认密码[：:]\s*([0-9A-Za-z]+)")
    _PLATFORM_LABEL = "湖北"

    # ── 湖北免账号模式专属常量 ──────────────────────────────────
    _PUBLIC_FIND_SMS_INFO_URL = "http://dzsd.hbfy.gov.cn/delimobile/tDeliSms/findSmsInfo"
    _PUBLIC_CAPTCHA_URL = "http://dzsd.hbfy.gov.cn/delimobile/loginCaptcha"

    def run(self) -> dict[str, Any]:  # pragma: no cover
        url = self.task.url
        if "dzsd.hbfy.gov.cn/sfsddz" in url:
            return self._run_account_mode(source_domain="dzsd.hbfy.gov.cn")
        if "dzsd.hbfy.gov.cn/hb/msg=" in url:
            return self._run_public_mode_http_first()
        raise ValueError(f"不支持的湖北送达链接: {url}")

    # ── 免账号短信模式（湖北特有）─────────────────────────────────

    def _run_public_mode_http_first(self) -> dict[str, Any]:  # pragma: no cover
        logger.info("开始处理湖北免账号链接(HTTP优先): %s", self.task.url)
        download_dir = self._prepare_download_dir()
        msg = self._extract_public_msg_code(self.task.url)

        if not msg:
            raise ValueError("湖北免账号链接缺少 msg 参数")

        # follow_redirects=True 对齐 requests.Session 默认行为（httpx 默认不跟）
        # 验证码暂停续跑：沿用同一会话 cookie 与 uuid（state 由上一次 CAPTCHA_REQUIRED 返回）
        state = runtime.captcha_state(self.task)
        cookies = state.get("cookies") if state.get("provider") == "hbfy_public" else None
        session = court_client(follow_redirects=True, cookies=cookies)
        session.headers.update(
            {
                "User-Agent": (
                    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
                ),
                "Referer": "http://dzsd.hbfy.gov.cn/deli-mobile-ui/",
            }
        )

        sms_info = self._find_public_sms_info(session, msg)
        if self._public_need_captcha(sms_info) or not self._public_has_downloadable_docs(sms_info):
            sms_info = self._find_public_sms_info_with_captcha(session, msg)

        doc_list = self._public_doc_list(sms_info)
        files, failed_details, skipped = self._download_public_documents(session, sms_info, download_dir)
        if files or skipped:
            total = len(doc_list)
            failed_count = len(failed_details)
            skipped_count = len(skipped)
            status = "completed" if failed_count == 0 else ("partial" if files else "failed")
            return {
                "source": "dzsd.hbfy.gov.cn",
                "mode": "public_http",
                "status": status,
                "files": files,
                "document_count": total,
                "downloaded_count": len(files),
                "failed_count": failed_count,
                "skipped_count": skipped_count,
                "skipped": skipped,
                "failed_details": failed_details,
                "summary": {"total": total, "success": len(files), "failed": failed_count, "skipped": skipped_count},
                "message": f"湖北免账号模式下载完成: 成功登记 {len(files)}/{total} 份"
                           + (f"，跳过已成功 {skipped_count} 份" if skipped_count else "")
                           + (f"，失败 {failed_count} 份" if failed_count else ""),
            }

        logger.warning("湖北免账号HTTP链路未下载到文书，降级Playwright重试")
        return self._run_public_mode_playwright(http_failure_reason="HTTP 分支未下载到任何文书")

    def _extract_public_msg_code(self, url: str) -> str:
        match = re.search(r"/hb/msg=([A-Za-z0-9]+)", url)
        if not match:
            return ""
        return match.group(1)

    def _find_public_sms_info(
        self, session: httpx.Client, msg: str, code: str = "", uuid: str = ""
    ) -> dict[str, Any]:  # pragma: no cover
        payload: dict[str, str] = {"msg": msg}
        if code:
            payload["code"] = code
        if uuid:
            payload["uuid"] = uuid

        resp = session.post(
            self._PUBLIC_FIND_SMS_INFO_URL,
            params={"t": str(int(time.time() * 1000))},
            json=payload,
            timeout=20,
        )
        if resp.status_code != 200:
            raise ValueError(f"湖北免账号查询失败: HTTP {resp.status_code}")

        body = resp.json()
        if not isinstance(body, dict):
            return {}
        data = body.get("data")
        if not isinstance(data, dict):
            return {}
        return data

    def _public_need_captcha(self, sms_info: dict[str, Any]) -> bool:
        return str(sms_info.get("isNeedCaptcha") or "N").upper() == "Y"

    def _public_doc_list(self, sms_info: dict[str, Any]) -> list[dict[str, Any]]:
        raw_doc_list = sms_info.get("docList")
        if isinstance(raw_doc_list, dict):
            return [raw_doc_list]
        if isinstance(raw_doc_list, list):
            return [item for item in raw_doc_list if isinstance(item, dict)]
        return []

    def _public_has_downloadable_docs(self, sms_info: dict[str, Any]) -> bool:
        for item in self._public_doc_list(sms_info):
            download_path = str(item.get("downloadPath") or "").strip()
            if download_path:
                return True
        return False

    def _get_public_captcha(self, session: httpx.Client) -> tuple[str, bytes] | None:
        resp = session.post(
            self._PUBLIC_CAPTCHA_URL,
            params={"t": str(int(time.time() * 1000))},
            timeout=20,
        )
        if resp.status_code != 200:
            return None

        body = resp.json()
        if not isinstance(body, dict):
            return None
        data = body.get("data")
        if not isinstance(data, dict):
            return None

        uuid = str(data.get("uuid") or "").strip()
        img_base64 = str(data.get("img") or "").strip()
        if not uuid or not img_base64:
            return None

        if "," in img_base64:
            img_base64 = img_base64.split(",", 1)[1]

        try:
            return uuid, base64.b64decode(img_base64)
        except Exception:
            logger.debug("解析公开验证码图片失败（已忽略）", exc_info=True)
            return None

    def _raise_public_captcha_required(self, session: httpx.Client) -> None:
        """人工验证码暂停：只取一次验证码图像并抛 CAPTCHA_REQUIRED，待用户输入后 resume。"""
        captcha_data = self._get_public_captcha(session)
        if not captcha_data:
            raise ValueError("湖北免账号验证码图像获取失败")
        uuid, image_bytes = captcha_data
        raise CourtDocumentDownloadError(
            CAPTCHA_REQUIRED,
            "湖北免账号链接需要人工验证码（未配置私有识别器或自动识别未通过）；请人工输入验证码后继续。",
            retriable=True,
            degradable=False,
            context={
                "site": "hbfy",
                "mode": "public_http",
                "captcha": {
                    "provider": "hbfy_public",
                    "title": "湖北电子送达验证码",
                    **runtime.decode_base64_image(image_bytes),
                    "state": {"provider": "hbfy_public", "uuid": uuid, "cookies": session.cookie_state()},
                },
            },
        )

    def _find_public_sms_info_with_captcha(self, session: httpx.Client, msg: str) -> dict[str, Any]:
        manual = runtime.captcha_answer(self.task)
        state = runtime.captcha_state(self.task)
        if manual and state.get("provider") == "hbfy_public" and state.get("uuid"):
            sms_info = self._find_public_sms_info(session, msg, code=manual, uuid=str(state["uuid"]))
            if self._public_has_downloadable_docs(sms_info):
                return sms_info
            # 人工答案未被接受：重新呈示新验证码等待用户，不假完成
            self._raise_public_captcha_required(session)

        recognizer = self.captcha_recognizer
        if recognizer is None:  # 无私有 plugins 环境下识别能力不可用 → 人工验证码暂停/续跑
            self._raise_public_captcha_required(session)

        last_sms_info: dict[str, Any] = {}
        for _ in range(6):
            captcha_data = self._get_public_captcha(session)
            if not captcha_data:
                continue

            uuid, image_bytes = captcha_data
            recognized = recognizer.recognize(image_bytes)
            code = re.sub(r"[^0-9A-Za-z]", "", recognized or "")
            if not code:
                continue

            sms_info = self._find_public_sms_info(session, msg, code=code, uuid=uuid)
            if sms_info:
                last_sms_info = sms_info
            if self._public_has_downloadable_docs(sms_info):
                return sms_info

        if self._public_has_downloadable_docs(last_sms_info):
            return last_sms_info

        self._raise_public_captcha_required(session)

    def _download_public_documents(  # pragma: no cover
        self, session: httpx.Client, sms_info: dict[str, Any], download_dir: Path
    ) -> tuple[list[str], list[dict[str, str]], list[dict[str, str]]]:
        """下载湖北免账号文书列表，返回 (FID 列表, 逐文件失败, 已成功跳过项)。"""
        files: list[str] = []
        failed: list[dict[str, str]] = []
        skipped: list[dict[str, str]] = []
        skip_ids = runtime.skip_remote_ids()
        download_base = download_dir.relative_to(runtime.media_root()).as_posix()

        for index, item in enumerate(self._public_doc_list(sms_info), 1):
            doc_name = str(item.get("docName") or "湖北送达文书").strip() or "湖北送达文书"
            remote_id = runtime.remote_id_of(item, fallback=f"{doc_name}#{index}")
            if remote_id and remote_id in skip_ids:
                skipped.append({"remoteId": remote_id, "name": doc_name})
                continue
            download_path = str(item.get("downloadPath") or "").strip()
            if not download_path:
                failed.append({"name": doc_name, "error": "缺少下载地址", "remoteId": remote_id})
                continue

            if download_path.startswith("http://") or download_path.startswith("https://"):
                full_url = download_path
            else:
                normalized = download_path if download_path.startswith("/") else f"/{download_path}"
                full_url = f"http://dzsd.hbfy.gov.cn/delimobile{normalized}"

            try:
                file_resp = session.get(full_url, timeout=30)
                if file_resp.status_code != 200 or not file_resp.content:
                    failed.append({"name": doc_name, "error": f"HTTP {file_resp.status_code}", "remoteId": remote_id})
                    continue

                pdf_path = str(item.get("pdfPath") or "").strip()
                suffix = Path(pdf_path).suffix if pdf_path else ""
                filename = self._safe_filename(f"{doc_name}{suffix or '.pdf'}")
                rel_path = f"{download_base}/{filename}"
                saved_name = default_storage.save(rel_path, ContentFile(file_resp.content))
                abs_path = runtime.media_root() / saved_name
                record = runtime.register_saved_file(abs_path, name=filename, source="dzsd.hbfy.gov.cn",
                                                     url=full_url, remote_id=remote_id)
                files.append(record["fid"])
            except Exception as exc:
                failed.append({"name": doc_name, "error": str(exc) or type(exc).__name__, "remoteId": remote_id})

        return files, failed, skipped

    def _ensure_browser_context(self) -> bool:  # pragma: no cover
        """确保浏览器上下文可用，返回是否由本次调用新建。

        requires_browser=False 下任务链路不会预建浏览器，免账号 HTTP 分支失败降级
        到 Playwright 时需要在这里按需创建，否则 self.page 为 None 直接死路。
        创建前先真探测 Chromium 二进制，不可用就抛 BrowserInstallError，不盲建。
        """
        if self.page is not None:
            return False
        if not browser_binary_available():
            raise BrowserInstallError(runtime.browser_unavailable_detail("湖北电子送达"))
        logger.info("湖北免账号模式无浏览器上下文，按需创建用于 Playwright 降级")
        context = self.browser_service.create_context(use_anti_detection=True)
        self.context = context
        self.page = context.new_page()
        return True

    def _run_public_mode_playwright(self, http_failure_reason: str = "") -> dict[str, Any]:  # pragma: no cover
        try:
            self._ensure_browser_context()
        except BrowserInstallError as exc:
            reason = http_failure_reason or "HTTP 分支失败原因见上游日志"
            environment = runtime.browser_environment()
            raise CourtDocumentDownloadError(
                "ZXFW_BROWSER_UNAVAILABLE",
                f"免账号模式 HTTP 分支已失败（{reason}），且浏览器不可用（python={environment['python']}，"
                f"playwrightInstalled={environment['playwrightInstalled']}）：{exc}",
                retriable=False,
                degradable=False,
                context={"environment": environment},
            ) from exc

        page = as_sync_page(self.page)
        logger.info("开始处理湖北免账号链接: %s", self.task.url)
        download_dir = self._prepare_download_dir()

        self.navigate_to_url(timeout=30000)
        page.wait_for_timeout(3000)
        self._solve_public_captcha_if_present()

        files: list[str] = []
        failed: list[dict[str, str]] = []
        skipped: list[dict[str, str]] = []
        skip_ids = runtime.skip_remote_ids()
        selectors = [
            "svg.downloadIcon",
            ".downloadIcon",
            "button:has-text('下载全部')",
            "button:has-text('预览文书')",
            "button:has-text('下载')",
        ]

        for selector in selectors:
            filepath = self._try_expect_download(selector, download_dir, prefix="hbfy_public")
            if filepath:
                files.append(filepath)
                break

        if not files:
            try:
                preview_btn = page.locator("button:has-text('预览文书')")
                if preview_btn.count() > 0:
                    preview_btn.first.click(force=True, timeout=3000)
                    page.wait_for_timeout(1000)
                    preview_path = self._try_expect_download(
                        "svg.downloadIcon", download_dir, prefix="hbfy_public_preview"
                    )
                    if preview_path:
                        files.append(preview_path)
            except Exception as exc:
                logger.warning("湖北免账号预览下载尝试失败: %s", exc)

        fids: list[str] = []
        for index, filepath in enumerate(files, 1):
            try:
                record = runtime.register_saved_file(filepath, name=Path(filepath).name,
                                                     source="dzsd.hbfy.gov.cn", url=self.task.url,
                                                     remote_id=f"hbfy_public_{index}")
                fids.append(record["fid"])
            except Exception as exc:
                failed.append({"name": Path(filepath).name, "error": str(exc)})

        if not fids and not skipped:
            self._save_page_state("hbfy_public_no_download")
            raise ValueError("湖北免账号链接未下载到任何文书")

        total = len(fids) + len(failed)
        failed_count = len(failed)
        status = "completed" if failed_count == 0 else ("partial" if fids else "failed")
        return {
            "source": "dzsd.hbfy.gov.cn",
            "mode": "public_playwright",
            "status": status,
            "files": fids,
            "document_count": total,
            "downloaded_count": len(fids),
            "failed_count": failed_count,
            "skipped_count": len(skipped),
            "skipped": skipped,
            "failed_details": failed,
            "summary": {"total": total, "success": len(fids), "failed": failed_count, "skipped": len(skipped)},
            "message": f"湖北免账号模式下载完成: 成功登记 {len(fids)}/{total} 份",
        }

    def _solve_public_captcha_if_present(self) -> None:  # pragma: no cover
        page = as_sync_page(self.page)
        captcha_input = page.locator("input[name='captcha']")
        if captcha_input.count() <= 0:
            return

        captcha_image = page.locator("img.code_img, img[src^='data:image'], img[src*='captcha']")
        submit_button = page.locator("button:has-text('提交验证'), button:has-text('提交')")

        recognizer = self.captcha_recognizer
        if recognizer is None and captcha_image.count() > 0:
            # 无私有识别器：呈示页面验证码截图等待人工，不空转假通过
            try:
                shot = captcha_image.first.screenshot()
            except Exception:
                shot = b""
            raise CourtDocumentDownloadError(
                CAPTCHA_REQUIRED,
                "湖北免账号页面需要人工验证码（未配置私有识别器）；请人工输入验证码后继续。",
                retriable=True,
                degradable=False,
                context={"site": "hbfy", "mode": "public_playwright",
                         "captcha": {"provider": "hbfy_browser", "title": "湖北电子送达验证码",
                                     **runtime.decode_base64_image(shot), "state": {"provider": "hbfy_browser"}}},
            )

        for _ in range(8):
            if captcha_image.count() <= 0 or submit_button.count() <= 0:
                break
            try:
                image_bytes = captcha_image.first.screenshot()
                recognized = recognizer.recognize(image_bytes)
                captcha_text = re.sub(r"[^0-9A-Za-z]", "", recognized or "")
                if not captcha_text:
                    captcha_image.first.click(force=True, timeout=1000)
                    page.wait_for_timeout(600)
                    continue

                captcha_input.first.click(force=True, timeout=1000)
                captcha_input.first.fill("")
                captcha_input.first.fill(captcha_text)
                submit_button.first.click(force=True, timeout=2000)
                page.wait_for_timeout(1500)

                if page.locator("text=送达文书").count() > 0:
                    return
                if page.locator("button:has-text('下载全部')").count() > 0:
                    return
            except Exception:
                logger.debug("尝试自动识别公开验证码失败（已忽略）", exc_info=True)
                continue

    def _try_expect_download(self, selector: str, download_dir: Path, prefix: str) -> str | None:  # pragma: no cover
        page = as_sync_page(self.page)
        try:
            target = page.locator(selector)
            if target.count() <= 0:
                return None
            with page.expect_download(timeout=15000) as download_info:
                target.first.click(force=True, timeout=3000)
            download = download_info.value
            filename = download.suggested_filename or f"{prefix}_{int(time.time())}.bin"
            filepath = download_dir / self._safe_filename(filename)
            download.save_as(str(filepath))
            logger.info("湖北免账号下载成功: %s", filepath)
            return str(filepath)
        except Exception:
            logger.debug("尝试免登录下载文书失败（已忽略）", exc_info=True)
            return None
