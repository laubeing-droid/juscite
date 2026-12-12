"""P05-W04 薄兼容层：替换被复制原件里的 Django hook（仅事件/配置/错误码三处）。

原 Django 面（element-templatesHybridSystem backend/apps/...）在 Juscite DSH 环境不存在；
本模块只提供同形状的薄实现，不改复制件里的任何 DOM/检索/冷却算法：
- LegalResearchTaskEventService.record_event(...)：原写 Django 事件表；这里改为
  logging（DSH 侧事件通道未接线，任务事件不落库、不影响检索行为）。
- REQUEST_ERROR：原 Django 错误码常量；这里保同名字符串（只作事件 error_code 载荷）。
- LegalResearchTuningConfig：原读 Django SystemConfig；这里读环境变量
  （WEIKE_SESSION_RESTRICT_COOLDOWN_SECONDS / WEIKE_SEARCH_API_DEGRADE_STREAK_THRESHOLD /
  WEIKE_SEARCH_API_DEGRADE_COOLDOWN_SECONDS），缺省值与原 dataclass 字段一致。
"""

from __future__ import annotations

import logging
import os

logger = logging.getLogger(__name__)

REQUEST_ERROR = "REQUEST_ERROR"


class LegalResearchTaskEventService:
    """薄事件钩子：同签名 record_event，只记 log，不写 Django 表。"""

    @staticmethod
    def record_event(
        *,
        task_id: str = "",
        stage: str = "",
        source: str = "",
        interface_name: str = "",
        method: str = "",
        url: str = "",
        status_code: int | None = None,
        duration_ms: int = 0,
        success: bool = True,
        error_code: str = "",
        error_message: str = "",
        request_summary: object = None,
        response_summary: object = None,
    ) -> None:
        logger.debug(
            "weike event stage=%s source=%s interface=%s status=%s success=%s error=%s task=%s",
            stage,
            source,
            interface_name,
            status_code,
            success,
            error_code or error_message or "-",
            task_id or "-",
        )


class LegalResearchTuningConfig:
    """薄配置：与原 dataclass 同字段名，值读环境变量（缺省=原默认）。"""

    def __init__(
        self,
        *,
        weike_session_restrict_cooldown_seconds: int = 180,
        weike_search_api_degrade_streak_threshold: int = 2,
        weike_search_api_degrade_cooldown_seconds: int = 180,
    ) -> None:
        self.weike_session_restrict_cooldown_seconds = weike_session_restrict_cooldown_seconds
        self.weike_search_api_degrade_streak_threshold = weike_search_api_degrade_streak_threshold
        self.weike_search_api_degrade_cooldown_seconds = weike_search_api_degrade_cooldown_seconds

    @classmethod
    def load(cls) -> "LegalResearchTuningConfig":
        def _int_env(name: str, default: int) -> int:
            raw = (os.environ.get(name) or "").strip()
            if not raw:
                return default
            try:
                return int(raw)
            except ValueError:
                logger.warning("weike 配置 %s 不是整数（%r），用默认 %s", name, raw, default)
                return default

        return cls(
            weike_session_restrict_cooldown_seconds=_int_env("WEIKE_SESSION_RESTRICT_COOLDOWN_SECONDS", 180),
            weike_search_api_degrade_streak_threshold=_int_env("WEIKE_SEARCH_API_DEGRADE_STREAK_THRESHOLD", 2),
            weike_search_api_degrade_cooldown_seconds=_int_env("WEIKE_SEARCH_API_DEGRADE_COOLDOWN_SECONDS", 180),
        )
