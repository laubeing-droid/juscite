# SOURCE — compliance_review/references 资产来源登记（P02-W14，2026-12-09）

- 来源仓库：`diligence`（本地克隆：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/diligence/20261206_克隆/diligence`，
  只读；仓锚 commit `4a6c651889c9`）。
- 许可：仓库根 `LICENSE` = **Apache-2.0**（实读原文）。
- 复制件：
  - `dsar-response.md` ← 原路径
    `privacy-legal/skills/dsar-response/SKILL.md`（成员 A0337 DSAR 两封信响应）。
  - `LICENSE.txt` ← 仓库根 `LICENSE` 全文（原 skill 目录无 LICENSE 原件，按施工单
    许可证义务第 1 条复制仓库根 LICENSE 为 LICENSE.txt）。
- 改了什么：Step 2 身份核验段原句
  `This pauses the clock (arguably) but don't sit on it`（默认停钟暗示）与 Step 5a
  Clock-start rule（时钟自收到起算，不因身份核验默认顺延）矛盾——改写为与 Clock-start
  rule 一致：不默认停钟，除非法域规则另有规定且具名引用。**其余全文逐字保留**
  （正文的 45-day 举例属原文叙述，本仓不引入其作为默认期限：法定时限一律按
  法域规则登记，请求行记法定时限规则与 internal SLA 两栏）。
- 结构化状态落点：`plugins/dsh-engine/cases/data-rights.js`（A0337 请求/逐系统
  登记/豁免状态机/三成品函数，草稿走现 mail drafts/save）；登记另见
  `plugins/dsh-engine/PROVENANCE.md` P02-W14 节。
