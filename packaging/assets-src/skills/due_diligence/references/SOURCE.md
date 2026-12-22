# SOURCE — due_diligence/references 资产来源登记（P02-W14，2026-12-09）

- 来源仓库：`diligence`（本地克隆：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/diligence/20261206_克隆/diligence`，
  只读；仓锚 commit `4a6c651889c9`）。
- 许可：仓库根 `LICENSE` = **Apache-2.0**（实读原文）。
- 复制件：
  - `material-contract-schedule.md` ← 原路径
    `corporate-legal/skills/material-contract-schedule/SKILL.md`（成员 A0375 重大合同披露清单）。
  - `LICENSE.txt` ← 仓库根 `LICENSE` 全文（原 skill 目录无 LICENSE 原件，按施工单
    许可证义务第 1 条复制仓库根 LICENSE 为 LICENSE.txt）。
- 改了什么：Step 3 数据表 `VDR reference` 行加 Juscite 适配注记——每条清单项挂
  本平台稳定来源行（已登记合同 documentId+revision、证据库来源行），逐条回原合同
  文本与条款，不脱离台账散抄。PA 定义/逐 prong 表/清单格式/consent overlay 方法
  原样保留；外发 schedule 与内部 consent overlay 分成品同源同版本。
- 结构化状态落点：`plugins/dsh-engine/cases/contracts.js`（pa_definition material
  prong / disclosure schedule 投影，A0375 与 A0098 共用文件）；登记另见
  `plugins/dsh-engine/PROVENANCE.md` P02-W14 节。

## P06-W10 · 2026-12-13

以下三份按原字节复制自上述 diligence，提交 4a6c651889c97cc9140580363c73e0eb17379c2b。沿用本目录 LICENSE.txt（Apache-2.0）。文件未改正文，仅改变落点及前两份文件名。

- A0374 · corporate-legal/skills/diligence-issue-extraction/SKILL.md → diligence-issue-extraction.md
- A0377 · corporate-legal/skills/ai-tool-handoff/SKILL.md → ai-tool-handoff.md
- A0377 · corporate-legal/agents/dataroom-watcher.md → dataroom-watcher.md

工作流在上级 SKILL.md 另作本地操作说明。上游的服务、目录和代理权限不在此运行。

## P12-W09 · 2026-12-23

- A0376 · `corporate-legal/skills/closing-checklist/SKILL.md`（commit `4a6c651889c97cc9140580363c73e0eb17379c2b`，Apache-2.0）→ `closing-checklist.md`。
- 唯一删改：将第 14 行宿主绝对路径 `Read ~/.claude/plugins/config/diligence/corporate-legal/deals/[code]/closing-checklist.yaml and use the modes below.` 替换为 `清单文件由 cases 交割区提供，路径见当前 matter。`；其余方法段原样保留。沿用本目录 `LICENSE.txt`（Apache-2.0）。

