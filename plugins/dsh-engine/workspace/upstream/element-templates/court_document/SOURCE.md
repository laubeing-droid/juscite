# P05-W59 · 法院文书爬虫框架（A0419）

来源仓库：`<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/element-templateselement-templatesHybridSystem/20261206_克隆/element-templatesHybridSystem`
（自动化/法院文书爬虫 `backend/apps/automation/services/scraper/scrapers/court_document/`，20261206 克隆）。

许可：该仓库根 `LICENSE` 为 MIT 条款 + 「附加限制条款·ADDITIONAL RESTRICTIONS（2026-11-29 起适用）」
（三项禁止：打包对外提供服务 / 转售 / 向他人收费；自用、内部执业、学习研究等允许）。
完整原文原样保留为同目录 `LICENSE.txt`；**不得**把这些文件或由它们改成的文件标成 MIT 或其他宽许可。
来源登记同时写入 `plugins/dsh-engine/PROVENANCE.md` 的 P05-W59 节；按主审集中令，改过的原文件一律不加文件头来源声明。

## 复制原件（整目录复制后薄适配）

`__init__.py`、`_http.py`、`_zxfw_direct_api_mixin.py`、`_zxfw_fallback_mixin.py`、`_zxfw_intercept_mixin.py`、
`base_court_scraper.py`、`daolv_sifa_songda_scraper.py`、`errors.py`、`gdems_scraper.py`、`hbfy_scraper.py`、
`jxfy_scraper.py`、`jysd_scraper.py`、`main.py`、`sfdw_scraper.py`、`zxfw_scraper.py`（15 个原件）。

新增薄适配文件（本包代码，非上游原件）：`runtime.py`（任务 DTO/FID、本地 media 存储、浏览器服务注入与
上下文清理计数、文档登记服务、人工验证码读取、网络/合成传输）、`leaf.py`（同步叶子逻辑）、
`cli.py`（随包 Office Python `-I -B -X utf8` stdin/stdout JSON 入口）。

## 薄适配差异（不改七站分派/列表/下载算法）

- Django `ScraperTask`/`default_storage`/`ServiceLocator`/`CourtSMS` 注入 → 现任务 DTO（Task）与本地
  media 根；成功文件结果 FID = `mat-` + sha256(绝对路径规范化，win32 小写)[:12]，与 workspace
  `materialId`/`pathMaterialId` 同式（不新增 checksum 体系）。
- 随包 Office Python 无 `httpx`：`_http.py` 用标准库 `urllib` 实现同名 httpx 风格接口；`court_client`
  显式消费现网络配置（`HTTPS_PROXY/HTTP_PROXY`/请求级 proxy），不再强制原 `trust_env=False`，不建第二代理配置；
  测试经 `runtime.http_transport` 注入合成传输，全程不访问真实法院。
- 浏览器：Playwright 走可注入浏览器服务；缺二进制时报告确切平台/Python 路径/playwrightInstalled/修复命令
  （`ZXFW_BROWSER_UNAVAILABLE`）；`CourtDocumentScraper._dispatch_to_scraper` 在 finally 清理子爬虫 context
  （原湖北降级路径自建 context 无 finally 清理，本包补上）。
- 签收独立：`_download_via_direct_api` 不再调用 `updateSdxxBySdzt`；`_confirm_receipt_via_direct_api` 改为独立
  用户签收动作（`action=confirm_receipt`），返回 confirmed/rejected/unknown，unknown 不自动重发。
  广东「确认并预览材料」与简易送达「下载文书并核验」等可能有送达/核验效果的按钮须 `userConfirmations`
  明确呈示并经用户确认后才可点击（未授权抛 `USER_CONFIRM_REQUIRED`，零点击）。
- 广东 ZIP：`files` 返回实际解压登记的 FID（`extracted_files` 保留真实路径）；`../` 等不安全条目跳过并列
  `skipped_entries`；解压失败抛 `GDEMS_ZIP_EXTRACT_FAILED`（不再返回「成功 0 件」）；逐条目失败与登记失败
  按每文件回报，部分失败 `status=partial`，全失败报失败。
- 人工验证码（原 A0412 语义）：道律系账号模式/湖北免账号验证码缺私有识别器时，取一次验证码图后抛
  `CAPTCHA_REQUIRED`（带 imageBase64 与会话 state），绝不 12 次空识别；用户输入 `captchaAnswer` 后续跑
  （沿用会话 cookie 与原 timestamp/uuid）。
- 跳过/续跑：请求可带 `skipRemoteIds`（已成功且 FID 落盘项），各站列表后跳过文件下载；同名不同远端 ID 各存
  一份（存储重名自动加后缀）；不支持/失败项逐文件回报；`summary={total,success,failed,skipped}`。
- 简易送达只取任务配置 `jysd_lawyer_phones`（所选律师手机号），不扫描全用户。
- 湖北主入口不再因缺 Chromium 阻断纯 HTTP 账号/免账号链路（浏览器仅 HTTP 失败降级时按需探测）。
