# 来源登记（P02-W09 · A0032）

- 来源仓库：`diligence`（Apache-2.0；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/diligence/20261206_克隆/diligence`）
- 来源版本：克隆目录 20261206（HEAD 见克隆仓 `.git`；本目录复制自 `commercial-legal/skills/stakeholder-summary/SKILL.md` 与 `commercial-legal/CLAUDE.md`）
- 原路径：`commercial-legal/skills/stakeholder-summary/SKILL.md`；Outputs 五分支摘自 `commercial-legal/CLAUDE.md` `## Outputs`（235–301 行区段）
- 改了什么：SKILL.md 全文复制后仅改现本地上下文/工具调用绑定——①Matter context/受众校准/渠道三处 `~/.claude/plugins/config/diligence/...` 路径改指当前律所上下文；②tracker 核销句改走现 docs review-delivery 登记（`GET /review-deliveries/get`，登记态 registered 才可写 tracked）；③格式节 header 指向文末 Outputs 五分支附录；④文末追加「Outputs 五分支约定」附录（复制自同家 CLAUDE.md）。长度阈值（Under 200 words、Slack 150）、收件人核销、升级对账等独特子要求逐字保留未删。
- 许可：Apache-2.0（本目录 LICENSE.txt = diligence 仓库根 LICENSE 全文）
- 确定性核销面：长度 200/199、Slack 149/150 边界与收件人核对函数在 `plugins/dsh-engine/docs/review-delivery.js`（非本目录）。
