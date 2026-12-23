from __future__ import annotations

import logging
import os

from .dsh_compat import LegalResearchTuningConfig

from . import api_optional
from .auth import WeikeAuthMixin
from .document import WeikeDocumentMixin
from .search import WeikeSearchMixin
from .transport import WeikeTransportMixin
from .types import WeikeCaseDetail, WeikeSearchItem, WeikeSession

logger = logging.getLogger(__name__)


class _ManagedCdpSession:
    """受管浏览器端点会话（P05-W04 唯一浏览器改动点，原 apps.core.services.browser.create_browser）。

    chromium.connect_over_cdp(<受管浏览器端点>)——端点由配置注入
    （环境变量 WEIKE_SESSION_ENDPOINT，由 weike_cli.py 调用方传入）；
    只开/关本 run 的专用 context/page，不 launch 第二 driver/Chromium、
    不使用整用户 Chrome profile；退出只关本会话 context，不关全浏览器
    （端点浏览器生命周期归受管方统一管理）。
    """

    def __init__(self, endpoint: str) -> None:
        self._endpoint = endpoint
        self._playwright = None
        self._context = None

    def __enter__(self):
        from playwright.sync_api import sync_playwright

        self._playwright = sync_playwright().start()
        browser = self._playwright.chromium.connect_over_cdp(self._endpoint)
        self._context = browser.new_context()
        page = self._context.new_page()
        return page, self._context

    def __exit__(self, exc_type, exc, tb):
        try:
            if self._context is not None:
                self._context.close()
        except Exception:
            logger.debug("关闭受管会话上下文失败（已忽略）", exc_info=True)
        self._context = None
        try:
            if self._playwright is not None:
                self._playwright.stop()
        except Exception:
            logger.debug("停止 Playwright driver 失败（已忽略）", exc_info=True)
        self._playwright = None
        return False


class WeikeCaseClient(WeikeAuthMixin, WeikeSearchMixin, WeikeDocumentMixin, WeikeTransportMixin):  # pragma: no cover
    LOGIN_URL = "https://www.wkinfo.com.cn/login/index"
    LAW_LIST_URL = "https://law.wkinfo.com.cn/judgment-documents/list"
    LAW_SSO_URL = "https://law.wkinfo.com.cn/boldUsers/checkValidate"
    HOME_URL = "https://www.wkinfo.com.cn/?lang="
    HOME_LOGIN_URL = "https://www.wkinfo.com.cn/login/checkValidate?lang=zh_CN"

    def __init__(self, *, tuning: LegalResearchTuningConfig | None = None) -> None:  # pragma: no cover
        if tuning is not None:
            config = tuning
        else:
            try:
                config = LegalResearchTuningConfig.load()
            except Exception:
                config = LegalResearchTuningConfig()
        self._session_restrict_cooldown_seconds = max(
            30,
            int(
                getattr(config, "weike_session_restrict_cooldown_seconds", self.SESSION_RESTRICT_COOLDOWN_SECONDS) or 0
            ),
        )
        self._search_api_degrade_streak_threshold = max(
            1,
            int(getattr(config, "weike_search_api_degrade_streak_threshold", 2) or 0),
        )
        self._search_api_degrade_cooldown_seconds = max(
            30,
            int(getattr(config, "weike_search_api_degrade_cooldown_seconds", 180)),
        )

    def open_session(  # pragma: no cover
        self,
        *,
        username: str,
        password: str,
        login_url: str | None = None,
    ) -> WeikeSession:
        normalized_login_url = self._normalize_login_url(login_url)
        private_api = api_optional.get_private_weike_api()
        if private_api is not None:
            try:
                session = private_api.open_http_session(
                    client=self,
                    username=username,
                    password=password,
                    login_url=normalized_login_url,
                )
                if isinstance(session, WeikeSession):
                    session.username = session.username or username
                    session.password = session.password or password
                    session.login_url = session.login_url or normalized_login_url
                    session.search_via_api_enabled = True
                    return session
                logger.warning("私有wk API open_http_session 返回类型不正确，回退Playwright")
            except Exception:
                logger.exception("私有wk API登录失败，回退Playwright登录")

        # P05-W04 改动点：原 `from apps.core.services.browser import create_browser`
        # + `cm = create_browser("default")` → 受管 CDP 端点会话（见 _ManagedCdpSession）。
        endpoint = (os.environ.get("WEIKE_SESSION_ENDPOINT") or "").strip()
        if not endpoint:
            raise RuntimeError("未配置受管浏览器端点（WEIKE_SESSION_ENDPOINT），weike DOM 分支具名不可用")
        cm = _ManagedCdpSession(endpoint)
        page, context = cm.__enter__()

        try:
            self._login_and_enter_law(
                page=page,
                username=username,
                password=password,
                login_url=normalized_login_url,
            )
            return WeikeSession(
                page=page,
                context=context,
                context_manager=cm,
                username=username,
                password=password,
                login_url=normalized_login_url,
            )
        except Exception:
            try:
                cm.__exit__(None, None, None)
            except Exception:
                logger.debug("退出浏览器上下文管理器失败（已忽略）", exc_info=True)
                pass
            raise


__all__ = [
    "WeikeCaseClient",
    "WeikeCaseDetail",
    "WeikeSearchItem",
    "WeikeSession",
]
