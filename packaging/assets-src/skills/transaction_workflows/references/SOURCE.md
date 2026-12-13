# SOURCE — transaction_workflows/references 资产来源登记（P02-W14，2026-12-09）

- 来源仓库：`diligence`（本地克隆：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/diligence/20261206_克隆/diligence`，
  只读；仓锚 commit `4a6c651889c9`，HEAD=4a6c651889c97cc9140580363c73e0eb17379c2b）。
- 许可：仓库根 `LICENSE` = **Apache-2.0**（实读原文）。
- 复制件：
  - `integration-management.md` ← 原路径
    `corporate-legal/skills/integration-management/SKILL.md`（成员 A0098 交割后整合计划）。
  - `LICENSE.txt` ← 仓库根 `LICENSE` 全文（原 skill 目录无 LICENSE 原件，按施工单
    许可证义务第 1 条复制仓库根 LICENSE 为 LICENSE.txt）。
- 改了什么（仅两处，其余全文保留）：
  1. **Tracker file 节 workplan day_1**：原模板 `target_date: "[close_date + 7 days]"`
     把 Day1 阶段名与建议偏移混淆（名称叫 Day 1 却自动挪到交割后第 7 天）。改为
     day_1 取 close_date 本身，并注明 Day1/30/90/180 均为可编辑建议计划日期，
     法定/购约硬期限一律取 PA 原文进 deadline + deadline_basis，不从阶段名自动推算。
  2. **Formula injection defense 节**：原手工单引号前缀清单改为指向本产品现成的
     `csv_export_guard` 工具（`plugins/dsh-engine/legal/index.js:295`，OWASP CSV
     Injection 口径 + RFC4180），原规则保留为绕开 guard 的兜底说明。
- 结构化状态落点：`plugins/dsh-engine/cases/contracts.js`（deal / pa_definition /
  post_closing_item 行，A0098+A0375 共用）；登记另见
  `plugins/dsh-engine/PROVENANCE.md` P02-W14 节。

## P06-W08 / A0327 · entity-compliance.md

[anthropics/diligence](https://github.com/anthropics/diligence/tree/4a6c651889c97cc9140580363c73e0eb17379c2b) 的 corporate-legal/skills/entity-compliance/SKILL.md，Apache-2.0，同目录 LICENSE.txt 比对一致。2026-12-13 适配说明：自定义管辖规则加实体类型，缺回执不判定逾期违法，名称候选人工核对且未列项目不改状态。五模式留作方法参照，实际记录在案件台账，原文其他产品的路径与命令不执行。
