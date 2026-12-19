"""
广东电子送达 (sd.gdems.com) 文书下载爬虫

特点:
- 先进入封面页
- 需要点击"确认并预览材料"按钮
- 下载压缩包并自动解压
- 支持无文书可下载的情况（书记员未放置文件时，确定按钮无绑定事件）
"""

from __future__ import annotations

import logging
import random
import time
import zipfile
from pathlib import Path
from typing import Any

from . import runtime
from .base_court_scraper import BaseCourtDocumentScraper, as_sync_page, media_download_rel_dir, media_download_target
from .errors import GDEMS_ZIP_EXTRACT_FAILED, USER_CONFIRM_REQUIRED, CourtDocumentDownloadError
from .runtime import ContentFile, default_storage, sanitize_filename, sanitize_upload_filename

logger = logging.getLogger("apps.automation")


class GdemsCourtScraper(BaseCourtDocumentScraper):  # pragma: no cover
    """
    广东电子送达 (sd.gdems.com) 文书下载爬虫

    特点:
    - 两步流程:确认预览 → 下载压缩包
    - 自动解压 ZIP 文件
    - 支持多种按钮定位策略
    - 检测无文书可下载的情况并返回通知内容
    """

    # 页面两种状态的判断依据:
    # - 有文书可下载: 页面存在 #submit-btn (绑定点击事件的确认按钮)
    # - 无文书可下载: 页面只有 div.login-button (无点击事件绑定的"确定"按钮)
    #   此时书记员尚未放置文件，点击"确定"不会跳转到预览/下载页

    def run(self) -> dict[str, Any]:  # pragma: no cover
        """
        执行文书下载任务

        Returns:
            下载结果字典
        """
        logger.info("=" * 60)
        logger.info("处理 sd.gdems.com 链接...")
        logger.info("=" * 60)

        # 导航到目标页面（使用更长超时，该网站响应较慢）
        self.navigate_to_url(timeout=60000)
        page = as_sync_page(self.page)

        # 等待页面加载
        page.wait_for_load_state("networkidle", timeout=30000)
        self._random_wait(3, 5)

        # 截图保存封面页
        screenshot_cover = self.screenshot("gdems_cover")

        # 检测页面状态：是否存在可点击的确认按钮
        if not self._has_clickable_confirm_button():
            logger.warning("页面无可点击的确认按钮（#submit-btn），书记员可能未放置文书文件")
            return self._build_no_document_result(screenshot_cover)

        # 页面「确认并预览材料」按钮可能产生送达/确认效果：须用户明确确认后才可点击（未授权批处理不代点）
        if not runtime.user_confirmed(self.task, "gdems_confirm"):
            self._save_page_state("gdems_confirm_required")
            raise CourtDocumentDownloadError(
                USER_CONFIRM_REQUIRED,
                "广东电子送达页面出现「确认并预览材料」按钮（可能产生送达/确认效果），须由用户明确确认后再继续；未授权批处理不代点。",
                retriable=False,
                degradable=False,
                context={"button": "确认并预览材料", "site": "gdems", "confirmKey": "gdems_confirm"},
            )

        # 点击"确认并预览材料"按钮
        self._click_confirm_button()

        # 截图保存预览页
        screenshot_preview = self.screenshot("gdems_preview")

        # 下载压缩包
        zip_abs_path, zip_rel_path = self._download_zip_file()

        # 解压 ZIP 文件（逐条目登记真实 FID；失败逐文件回报，失败是失败不假成功）
        extracted_records, failed_details, skipped_entries = self._extract_zip_file(zip_abs_path, zip_rel_path)
        all_files = [row["fid"] for row in extracted_records]
        failed_count = len(failed_details)
        status = "completed" if failed_count == 0 else ("partial" if all_files else "failed")
        if not all_files:
            self._save_page_state("gdems_extract_failed")
            raise CourtDocumentDownloadError(
                GDEMS_ZIP_EXTRACT_FAILED,
                f"广东电子送达压缩包解压/登记失败：成功 0/{len(failed_details) + len(skipped_entries)}"
                f"（失败 {failed_count}，跳过不安全条目 {len(skipped_entries)}）"
                + (f"；{failed_details[0]['name']}: {failed_details[0]['error']}" if failed_details else ""),
                retriable=True,
                degradable=False,
                context={"failed_details": failed_details, "skipped_entries": skipped_entries, "zip_file": zip_rel_path},
            )

        return {
            "source": "sd.gdems.com",
            "status": status,
            "zip_file": zip_rel_path,
            "extracted_files": [row["path"] for row in extracted_records],
            "files": all_files,
            "file_details": extracted_records,
            "failed_details": failed_details,
            "failed_count": failed_count,
            "skipped_entries": skipped_entries,
            "file_count": len(all_files),
            "document_count": len(all_files) + failed_count,
            "summary": {"total": len(all_files) + failed_count, "success": len(all_files), "failed": failed_count, "skipped": 0},
            "screenshots": [screenshot_cover, screenshot_preview],
            "message": f"成功下载并解压登记 {len(all_files)} 个文件" + (f"，失败 {failed_count} 个" if failed_count else ""),
        }

    def _has_clickable_confirm_button(self) -> bool:  # pragma: no cover
        """
        检测页面是否存在可点击的确认按钮

        有文书可下载时，页面会渲染 #submit-btn 元素（绑定验证码提交事件）。
        无文书可下载时，页面只有 div.login-button "确定"按钮，但该按钮
        没有绑定任何点击事件，点击后不会跳转。

        Returns:
            True 表示存在可点击的确认按钮（有文书），False 表示无
        """
        page = as_sync_page(self.page)
        # 检查 #submit-btn（有文书时绑定事件的按钮）
        submit_btn = page.locator("#submit-btn")
        if submit_btn.count() > 0 and submit_btn.first.is_visible():
            logger.info("检测到 #submit-btn 确认按钮，页面有文书可下载")
            return True

        logger.info("未检测到 #submit-btn 确认按钮，页面可能无文书可下载")
        return False

    def _extract_canvas_notification(self) -> str:  # pragma: no cover
        """
        提取 canvas 上绘制的通知文本

        页面 JS 在 $(document).ready 中将通知文字绘制到 canvas 上，
        我们从 JS 变量中提取原始文本（而非 OCR canvas 像素）。

        Returns:
            canvas 上显示的通知文本，提取失败返回空字符串
        """
        page = as_sync_page(self.page)
        try:
            text = page.evaluate("""() => {
                // 页面 JS 在 $(document).ready 中定义 var text = "..." 并绘制到 canvas
                // 从内联 script 中提取该变量值
                var scripts = document.querySelectorAll('script:not([src])');
                for (var s of scripts) {
                    var content = s.textContent;
                    var match = content.match(/var\\s+text\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"/);
                    if (match) {
                        // 使用 JSON.parse 正确处理转义序列（\\n → 换行等）
                        try {
                            return JSON.parse('"' + match[1] + '"');
                        } catch(e) {
                            return match[1]
                                .replace(/\\\\n/g, '\\n')
                                .replace(/\\\\t/g, '\\t')
                                .replace(/\\\\"/g, '"');
                        }
                    }
                }
                return '';
            }""")
            if text:
                logger.info("已提取 canvas 通知文本，长度: %d", len(text))
            return text or ""
        except Exception as e:
            logger.warning("提取 canvas 通知文本失败: %s", e)
            return ""

    def _build_no_document_result(self, screenshot_cover: str) -> dict[str, Any]:  # pragma: no cover
        """
        构建无文书可下载时的返回结果

        Args:
            screenshot_cover: 封面页截图路径

        Returns:
            包含通知内容的结果字典
        """
        # 提取页面上的通知内容
        notification_text = self._extract_canvas_notification()
        if notification_text:
            preview_text = notification_text[:200] + ("..." if len(notification_text) > 200 else "")
            logger.info("通知内容摘要: %s", preview_text)

        # 保存页面状态用于调试
        self._save_page_state("gdems_no_document")

        return {
            "source": "sd.gdems.com",
            "status": "no_document",
            "zip_file": "",
            "extracted_files": [],
            "files": [],
            "file_count": 0,
            "document_count": 0,
            "summary": {"total": 0, "success": 0, "failed": 0, "skipped": 0},
            "screenshots": [screenshot_cover],
            "notification_text": notification_text,
            "message": "书记员尚未放置文书文件，确定按钮无法点击，无文书可下载",
        }

    def _random_wait(self, min_s: float, max_s: float) -> None:  # pragma: no cover
        """随机等待，模拟人工操作间隔"""
        time.sleep(random.uniform(min_s, max_s))

    def _find_locator(self, selectors: list[str], label: str) -> Any | None:  # pragma: no cover
        """
        按顺序尝试多个选择器，返回第一个可见的定位器

        Args:
            selectors: 选择器列表
            label: 用于日志的描述

        Returns:
            找到的定位器，或 None
        """
        page = as_sync_page(self.page)
        for selector in selectors:
            try:
                loc = page.locator(selector)
                if loc.count() > 0 and loc.first.is_visible():
                    logger.info("通过 '%s' 找到 %s", selector, label)
                    return loc
            except Exception:
                logger.debug("探测候选选择器失败（已忽略）", exc_info=True)
                pass
        return None

    def _click_confirm_button(self) -> None:  # pragma: no cover
        """点击"确认并预览材料"按钮，尝试多种定位策略"""
        page = as_sync_page(self.page)
        try:
            selectors = [
                "#submit-btn, #confirm-btn, .submit-btn, .confirm-btn",
                "button:has-text('确认'), button:has-text('确定'), button:has-text('预览')",
            ]
            submit_button = self._find_locator(selectors, "确认按钮")

            # 文本定位器单独处理（get_by_text 接口不同）
            if not submit_button:
                try:
                    btn = page.get_by_text("确认并预览材料", exact=False)
                    if btn.count() > 0 and btn.first.is_visible():
                        submit_button = btn
                        logger.info("通过文本找到确认按钮")
                except Exception:
                    logger.debug("按文本探测确认按钮失败（已忽略）", exc_info=True)
                    pass

            if submit_button and submit_button.count() > 0:
                submit_button.first.click()
                logger.info("已点击'确认并预览材料'按钮")
                page.wait_for_load_state("networkidle", timeout=30000)
                self._random_wait(5, 7)
            else:
                logger.warning("未找到确认按钮，可能页面已经在预览状态")
        except Exception as e:
            logger.warning("点击确认按钮时出错: %s，继续尝试下载", e)

    def _download_zip_file(self) -> tuple[Path, str]:
        """
        下载压缩包文件

        Returns:
            (ZIP 本地绝对路径, media 相对路径)

        Raises:
            ValueError: 下载失败时抛出异常
        """
        download_xpath = "/html/body/div/div[1]/div[1]/label/a/img"
        selectors = [
            "a.downloadPackClass",
            f"xpath={download_xpath}",
            "label a:has(img)",
            "a:has-text('送达材料')",
            "a:has-text('下载'), button:has-text('下载'), [title*='下载']",
        ]

        page = as_sync_page(self.page)
        try:
            download_button = self._find_locator(selectors, "下载按钮")

            if not download_button or download_button.count() == 0:
                self._save_page_state("gdems_no_download_button")
                raise ValueError("找不到下载按钮")

            download_button.first.scroll_into_view_if_needed()
            self._random_wait(1, 2)

            with page.expect_download(timeout=60000) as download_info:
                download_button.first.click()
                logger.info("已点击下载按钮，等待下载...")

            download = download_info.value
            safe_name = sanitize_upload_filename(download.suggested_filename or "documents.zip")
            zip_abs_path, zip_rel_path = media_download_target(self.task.id, safe_name)
            download.save_as(str(zip_abs_path))
            logger.info("ZIP 文件已保存: %s", zip_rel_path)
            return zip_abs_path, zip_rel_path

        except Exception as e:
            logger.error("下载失败: %s", e)
            self._save_page_state("gdems_download_error")
            raise ValueError(f"文件下载失败: {e}") from e

    def _extract_zip_file(self, zip_filepath: Path, zip_rel_path: str = "") -> tuple[list[dict[str, Any]], list[dict[str, str]], list[str]]:  # pragma: no cover
        """
        解压 ZIP 文件（逐条目经 default_storage 写入 media，防止 ZipSlip；逐文件登记真实 FID）。

        Returns:
            (成功登记记录列表, 逐文件失败列表, 跳过的不安全条目列表)
        """
        extracted: list[dict[str, Any]] = []
        failed: list[dict[str, str]] = []
        skipped: list[str] = []
        extract_rel_dir = f"{media_download_rel_dir(self.task.id)}/extracted"

        try:
            zip_ref = zipfile.ZipFile(zip_filepath, "r")
        except (zipfile.BadZipFile, OSError, ValueError) as e:
            raise CourtDocumentDownloadError(
                GDEMS_ZIP_EXTRACT_FAILED,
                f"ZIP 解压失败: {e}",
                retriable=True,
                degradable=False,
                context={"zip_file": zip_rel_path, "error": str(e)},
            ) from e
        try:
            with zip_ref:
                for member in zip_ref.infolist():
                    if member.is_dir():
                        continue
                    # 防止 ZipSlip：拒绝 .. 等非法路径片段
                    parts = [p for p in member.filename.replace("\\", "/").split("/") if p]
                    if not parts or any(p in (".", "..") for p in parts):
                        logger.warning("跳过不安全的 ZIP 条目: %s", member.filename)
                        skipped.append(member.filename)
                        continue

                    safe_name = sanitize_upload_filename(parts[-1])
                    rel_dir = extract_rel_dir
                    if len(parts) > 1:
                        sub_dirs = "/".join(sanitize_filename(part) for part in parts[:-1] if sanitize_filename(part))
                        rel_dir = f"{extract_rel_dir}/{sub_dirs}" if sub_dirs else extract_rel_dir
                    try:
                        data = zip_ref.read(member)
                        saved = default_storage.save(f"{rel_dir}/{safe_name}", ContentFile(data))
                        abs_path = runtime.media_root() / saved
                        record = runtime.register_saved_file(
                            abs_path, name=safe_name, source="sd.gdems.com", url=zip_rel_path,
                            doc_no=member.filename, remote_id=member.filename,
                        )
                        record["zipEntry"] = member.filename
                        extracted.append(record)
                    except Exception as exc:
                        logger.warning("ZIP 条目解压/登记失败: %s (%s)", member.filename, exc)
                        failed.append({"name": member.filename, "error": str(exc) or type(exc).__name__})
            logger.info("ZIP 文件已解压,共登记 %s 个文件", len(extracted))
        except (OSError, ValueError, zipfile.BadZipFile) as e:
            logger.error("解压失败: %s", e)
            raise CourtDocumentDownloadError(
                GDEMS_ZIP_EXTRACT_FAILED,
                f"ZIP 解压失败: {e}",
                retriable=True,
                degradable=False,
                context={"zip_file": zip_rel_path, "error": str(e)},
            ) from e
        return extracted, failed, skipped
