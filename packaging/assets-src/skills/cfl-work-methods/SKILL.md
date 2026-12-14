---
name: cfl-work-methods
description: 档案定制、快问分诊、安装信任和停用管理
---
以下美国法参考不默认执行 DSAR 或美国特权流程。

## 档案定制（美国参考）
仅变更指定偏好，保留来源与审阅标记，见 references/ai-customize-source.md、references/ai-practice-CLAUDE.md。
## 快问分诊（美国参考）
按团队通常知会边界校准；新数据流、未知场景进入研究，不宣称合法。见 references/is-this-a-problem-source.md、references/product-practice-CLAUDE.md。
## 安装信任（美国参考）
先检查来源与权限，见 references/skill-installer-source.md、references/builder-practice-CLAUDE.md。
## 停用管理（美国参考）
核依赖再停用，见 references/skill-manager-source.md。

## 管辖假设
仅取 references/root-CLAUDE.md 中 Plugin CLAUDE.md 对配置模板的说明，以及 references/privacy-dsar-source.md 的 Jurisdiction assumption 节。逐项列明资料主体、处理活动、控制者所在法域与配置是否一致。城市、假设法域和时间效力分列，大陆与香港各自待核。未明记 UNKNOWN。GDPR 与美国范例不得转为中国法结论，默认不执行完整 DSAR 或美国特权流程。

## 引文分层和回链

给每条引文保留原句、来源标识、材料版本、定位和核验结果。正文前调用 cite_sources，模型知识、工具读取和用户提供分别标为 model、tool、user。模型自述的 settled 仅调整核查顺序，不表示法律现行、适用或已核。具体条款、页号和段号在查到原件之前标为 UNKNOWN。

案卷报告放置引语前，用 workspace_cite 取得当前版本和原始摘录。遇到多处命中要明选位置。交付前用 workspace_verify_quote 或 quote_back_check 按已登记版本复核，缺版、失权、缺文字层或无法匹配须列明未核原因。跨页标记仅允许真实相邻顺序页。不得以同名文件、模型记忆或其他会话的结论代替原件。以下外文分层示例不作为任何法域的现行法结论。

> **Source attribution tiering.** Tag every citation with its source. For model-knowledge citations, use one of three tiers rather than a single blanket "verify" tag:
>
> - `[settled]` — stable, well-known statutory and regulatory references unlikely to have changed (e.g., GDPR Art. 33, CCPA § 1798.100, FTC Act § 5, 45-day CCPA response window under § 1798.130(a)(2) as a concept). Still verify before filing, but lower priority.
> - `[verify]` — model-knowledge citations that are real but should be verified: specific implementing regulations, agency guidance, case holdings, thresholds, effective dates, post-2023 amendments.
> - `[verify-pinpoint]` — pinpoint citations (specific subsection letters, volume/page numbers, paragraph numbers, regulatory subpart references) carry the highest fabrication risk and should ALWAYS be verified against a primary source.
>
> Tool-retrieved citations keep their source tag (`[Westlaw]`, `[issuing authority site]`, or the MCP tool name); web-search citations remain `[web search — verify]`; user-supplied citations remain `[user provided]`. The tiering surfaces the real verification work — a reader who verifies everything verifies nothing. Never strip or collapse the tags.

## 合同续约核对（仅作分工参考）

按 diligence 的 managed-agent-cookbooks/renewal-watcher 思路，先由经办人确认法域、合同范围和通知基准日。阅读人员只提取获准合同的原文和位置，期限核对人员逐项列出原约定、计算假设及不明之处，经办人复核后再拟内部提醒。出现缺页、冲突、日期不可算或交接字段不符合约定时，停止流转，标待核并交还经办人。
仅按需阅读 references/agent.yaml 及 subagents-repo-reader.yaml、subagents-deadline-calculator.yaml、subagents-alert-writer.yaml。父任务不能据此取得写入、MCP 或外发权限。references/lint-tool-scope.py、references/validate.py 为上游检查方法参考，禁止据此自动执行脚本或启用托管代理。此处不启动美国特权、DSAR、发送或自动续约流程，不推断任何法域的法定期限。
