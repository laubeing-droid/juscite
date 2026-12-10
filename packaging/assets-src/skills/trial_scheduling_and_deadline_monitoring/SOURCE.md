# SOURCE — trial_scheduling_and_deadline_monitoring/references

| 文件 | 来源仓库与版本 | 原路径 | 许可 | 本目录怎么用 | 改了什么 |
|---|---|---|---|---|---|
| references/docket-watcher.md | diligence @ 20261206_克隆 | litigation-legal/agents/docket-watcher.md | Apache-2.0（原仓库根 LICENSE 为 Apache-2.0；本目录沿用同仓许可） | A0399 法院文书监查双不信任规则完整原件（复制后适配） | 两处：①删 Trellis/CourtListener/PACER 自动连接与 Slack 自动发信话术（改为连接与发送须真实已配置且用户操作，周期检查只有用户明确创建定时任务才接）；②持久检查记录改走 Juscite cases 来文人审链（case_intakes docket_json/deadline_leads_json），不写 out/*.md。两条不信任规则与 quiet≠clean 原话逐字保留 |

登记义务照记：不得把本目录或由其改成的文件标成 MIT 或其他宽许可；对外发布前由业主掌握条款。
