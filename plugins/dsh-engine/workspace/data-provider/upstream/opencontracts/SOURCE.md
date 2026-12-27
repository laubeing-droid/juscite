## P05-W63 权威源抓取

OpenContracts，https://github.com/Open-Source-Legal/OpenContracts，20261206_克隆/OpenContracts，86e7653463ea06edb1732d38c07da24e1dbd30e6。MIT，Copyright (c) 2026 John Scrudato IV。已核仓根 LICENSE 全文，原件目录无独立 LICENSE、NOTICE 或 AUTHOR；原文保存在 workspace/data-provider/upstream/opencontracts/LICENSE.txt。

2026-12-13，opencontractserver/pipeline 下 base/base_authority_source_provider.py 的 AuthorityRequest 和 BaseAuthoritySourceProvider 形状，authority_source_providers/{us_code_provider,cfr_provider,federal_register_provider}.py 的定位与解析逻辑复制后适配至 workspace/data-provider/authority-worker.py。去除 Django、HTTP 及自动关系写入，保留版本与分项、排除注释且保留 tail，关系仅记来源，禁止把摘要视为全文。opencontractserver/enrichment/services/authority_discovery_service.py 的候选顺序适配为静态表，非 direct 映射须等待法律模块受信供给。

authority_source_providers/agentic_web_locator_provider.py 的 _run_agent 方法取公开引文、法域与查页预算语义。workspace/data-provider/authority.js 以 Node 内建 HTTPS、现宿主授权与 Pi 工具衔接，固定域名，独立地址校验，无第三方 HTTP 依赖。knowledge/client-api.mjs 只写原件引用元数据，无自动摄取。法律效力一律 UNKNOWN。
