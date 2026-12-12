# weike（element-templates element-templatesHybridSystem 来源叶子，P05-W04）

来源仓库：element-templatesHybridSystem（MIT）。原路径：
`backend/apps/legal_research/services/sources/weike/`（20261206_克隆 快照）。
本目录 = 可选 DOM 源叶子，由 `legal/weike_cli.py` 以子进程方式调用；编排主体
（主查询/扩展/反馈/混分/双模型合分）在 `legal/case-research.js`，不放这里。

## 复制的文件与改动点

| 文件 | 复制方式 | 改动 |
|---|---|---|
| auth.py | 原样（逐字节） | 无 |
| client.py | 原样复制后改 2 处 | ① tuning 配置导入改 `dsh_compat`（原 Django `apps.legal_research.services.similarity.tuning_config`）；② `open_session` 里原 `from apps.core.services.browser import create_browser` + `create_browser("default")` 改为 `_ManagedCdpSession`：`chromium.connect_over_cdp(受管端点)`（端点由环境变量 `WEIKE_SESSION_ENDPOINT` 注入），只开/关本 run 专用 context/page，不 launch 第二 Chromium、不用整用户 Chrome profile |
| search.py | 原样复制后改 1 处 | 事件导入改 `dsh_compat`（原 `apps.legal_research.services.task.event_service`） |
| document.py | 原样复制后改 2 处 | 事件导入改 `dsh_compat`；`REQUEST_ERROR` 错误码常量改 `dsh_compat` |
| transport.py / types.py / api_optional.py / __init__.py | 原样（逐字节） | 无（search/document/client 的同包依赖与响应访问器，A1301 卡 source_files 点名的保留件） |
| dsh_compat.py | 新增薄兼容层 | 只替换三处 Django hook：事件服务（同签名 record_event→logging）、REQUEST_ERROR 常量、tuning 配置（读环境变量，缺省=原默认）。不含任何检索算法 |
| 本 README.md | 新增 | 来源与改动点记录（本文件） |

## 不改的算法

DOM 检索/高级筛选 URL 参数、详情取回、PDF/DOC 下载、C_001_009 会话限制冷却
（SESSION_RESTRICT_COOLDOWN_SECONDS）、私有 API 降级熔断（search_api_degrade）
等全部按原件保留；auth.py 内 `_ensure_playwright_session` 的旧 `create_browser`
回退路径在本流程不可达（CLI 的 open_session 总是给出 CDP 会话页面），原件未动。

## 运行约定

- 由 `legal/weike_cli.py` 用受管 Office Python 以 child_process 调用；stdin JSON
  `{action, sessionEndpoint, params}`，stdout 只回一行 JSON。
- `sessionEndpoint` 注入环境变量 `WEIKE_SESSION_ENDPOINT`。
- 浏览器走受管端点（A1043 分配的专用 browser_session/上下文/target），本目录
  不自带 Chromium（依赖见 `packaging/assets-src/skills/legal_document_formatting/requirements.txt`
  的 weike 可选源叶子两行，注释标明不重复分发 Chromium）。
