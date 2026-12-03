# 结构与边界

`index.js` 挂载同源 API、六个纯函数/只读工具及唯一数据库；`drafts.js` 编排登记事实、检查编号/引用和逐字来源；`calculations.js` 是专利计算唯一实现；`client/patent-client.js` 使用现有请求 helper 与应用页 slot。

`patent_documents` 保存草稿输入、正文、材料报告、状态和案件 ID；`patent_versions` 保存被替换修订。`patent_imports` 和 `patent_bibliography` 保存用户明确导入的著录及批次来源。它们不是第二案件库、律师任务账、费用收付账或法律期限表。原案件、日历、Butler 和 calc 收付台账仍由原包拥有。

写操作采用 SQLite IMMEDIATE 事务和文档 expectedRevision；来源确认跨域完成后再次在事务内检查修订，过期写入 409。归档/历史恢复保留原 ID 和旧修订。只返回声明的 HTTP 缓冲响应，不接受任意文件路径，不创建下载/抓取执行器。

跨域只限现有 `127.0.0.1` HTTP 数据面，当前准入 cookie 在入口捕获一次、仅 cookie 白名单透传，`redirect:error`，退出中止并等待。Word草稿导出复用既有docs `/review/revisions` 的空修订计划，以完整保存正文构建可编辑DOCX，文件仍沿docs原exports备份归属；不新增Word引擎/路由或公式账。无远端 fetch、凭据/模型 key、SMTP 或后台下载通道。技术材料中出现的指令不会执行。

净室输入为 #111 已裁功能做法与公开官方数值；不复制上游脚本、模板、商业通道、第三方表达或技能原件。旧底稿的“滞纳金5%×6月封顶”已按当前官方来源改为明确5–25%档；期限不在此据旧表自动计算。五维/词项启发式保留假设和 UNKNOWN 法律状态。

所有工具 policy=auto，因为只返回草稿/报告/查询/试算结果，不写库、不外发、不申请。实际保存与状态操作只在正常 HTTP 用户动作发生；仍受公共账户与同源准入。共享 manifest、allowlist、备份 owned 路径及五件套总表由根集成，不另设绕过入口。
