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

---

## P02-W59 补记（2026-12-10）

- 复制件追加：`pia-generation.md` ← 原路径
  `privacy-legal/skills/pia-generation/SKILL.md`（成员 A0336 PIA 生成；283 行完整迁入）。
  同上仓锚 `4a6c651889c9`（本包开工时实跑 `git rev-parse HEAD` 复核一致）。
- 改了什么：
  1. frontmatter 加 `user-invocable: false`；
  2. frontmatter 之后、正文之前插 P02-W59 Juscite 适配注记（blockquote）：来源仓库/
     commit/原路径/改动说明＋上游版本对账落 review-deliveries 合规 manifest（上游政策
     推进→旧 PIA 标 stale 不静默保留；severity floor：高风险 triage 不得无解释降为低或
     approved）＋无 seed 用默认模板并注明、法律缺口保持可见＋「不含监管正式 DPIA」边界
     原文保留（请求监管 DPIA 时指出缺具体监管表/字段并继续按具名要求生成完整草稿，
     不把内部模板标正式通过）＋无 triage 时 Step 0 自行完成子检查。**其余正文逐字保留**
     （本包核验脚本 VERBATIM-ALL-PASSED：目标正文与源正文逐字节一致）。
- `LICENSE.txt`（Apache-2.0，P02-W14 已置）原样保留；产品代码落点与登记另见
  `plugins/dsh-engine/PROVENANCE.md` P02-W59 节。

## P04-W13 补记（2026-12-23）

- 复制件追加（同上仓锚 `4a6c651889c9`，**Apache-2.0**，`LICENSE.txt` 原样保留）：
  - `launch-review.md` ← `product-legal/skills/launch-review/SKILL.md`（成员 `A0339` 发布审查八类框架）。改动：frontmatter 增 `user-invocable: false`，正文前插 Juscite 适配注记（纠正七类名引用 `eight-category-framework.md`、禁 UI-only 自动免审 privacy/security、AI 触发研究待办且 8 类完整、house 快速尺度不清除法源必需条件、双产物同 revision 且摘要无内部推演、零自动发工单），其余全文逐字保留。
  - `eight-category-framework.md` ← `product-legal/skills/launch-review/references/seven-category-framework.md`（成员 `A0339`，原文件实含 8 类，落目标已更名为 `eight-category-framework.md`）。改动：正文前插四态依据与禁自动跳过注记，其余全文逐字保留。
  - `marketing-claims-review.md` ← `product-legal/skills/marketing-claims-review/SKILL.md`（成员 `A0340` 营销主张核查）。改动：frontmatter 增 `user-invocable: false`，正文前插 Juscite 适配注记（10 句五类分母完整、模糊句保不处理理由、旧硬件 benchmark 标未充分支持、未核法条不标已法律批准、logo 暗示列需人工审图未覆盖、短长资产均交实改稿），其余全文逐字保留。
