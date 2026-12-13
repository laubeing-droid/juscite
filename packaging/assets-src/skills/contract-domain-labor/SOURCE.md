# SOURCE — contract-domain-labor/references

| 文件 | 来源仓库与版本 | 原路径 | 许可 | 本目录怎么用 | 改了什么 |
|---|---|---|---|---|---|
| references/leave-tracker.md | diligence @ 20261206_克隆 | employment-legal/agents/leave-tracker.md ＋ employment-legal/skills/log-leave/SKILL.md（两件合并为一份参考） | Apache-2.0（原仓库根 LICENSE 为 Apache-2.0） | A0333 休假决策点方法原件（复制后适配合并） | ①删 log-leave wrapper 的 5 工作日 designation / 15 天 med cert / 75% exhaustion 三处硬编码通用默认；②删"Leave tracker will alert automatically"假自动话术，改为提醒须用户明确创建、周期执行不自动发解雇/拒绝休假/HR 消息；③HRIS 断链降级本地登记时明告 lastUpdated 与覆盖范围；④持久登记改走 Juscite cases 休假登记（leave_register 表），不维护 YAML 第二真相源。agent 的真实排班/并行时钟/研究规则主体与 USERRA 申请复职窗/雇主义务分列全部保留 |

登记义务照记：不得把本目录或由其改成的文件标成 MIT 或其他宽许可；对外发布前由业主掌握条款。

- P08-W05 工时问答见 references/wage-hour-qa.md，来源及改动详见 references/SOURCE.md，Apache-2.0 原文见 references/LICENSE.txt。
