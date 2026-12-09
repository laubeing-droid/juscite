# SOURCE — contract-domain-labor/references 资产来源登记（P02-W14，2026-12-09）

- 来源仓库：`diligence`（本地克隆：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/diligence/20261206_克隆/diligence`，
  只读；仓锚 commit `4a6c651889c9`）。
- 许可：仓库根 `LICENSE` = **Apache-2.0**（实读原文）。
- 复制件：
  - `internal-investigation.md` ← 原路径
    `employment-legal/skills/internal-investigation/SKILL.md`（成员 A0332 内部调查族）。
  - `international-expansion.md` ← 原路径
    `employment-legal/skills/international-expansion/SKILL.md`（成员 A0334 跨国用工扩张）。
  - `LICENSE.txt` ← 仓库根 `LICENSE` 全文（原 skill 目录无 LICENSE 原件，按施工单
    许可证义务第 1 条复制仓库根 LICENSE 为 LICENSE.txt）。
- 改了什么：
  1. `internal-investigation.md`：frontmatter 之后、正文之前加一段 Juscite 适配注记
     （统一名词：investigation matter→cases registry 非诉事项（investigations.js）、
     documents→证据库稳定来源行材料、memo.md→docs 插件出件；法域标签：Upjohn/
     Weingarten/Garrity 仅美国法域研究问题，对应法域待研究）。**其余全文逐字保留。**
  2. `international-expansion.md`：Step 5 tracker `open_items` schema 补显式
     `depends_on` 字段说明（原 schema 缺依赖字段，本仓具名补齐——只有真实完成
     依据才解锁下游，未明示依赖不假关键路径）。**其余全文逐字保留。**
- 结构化状态落点：`plugins/dsh-engine/cases/investigations.js`（A0332）、
  `plugins/dsh-engine/cases/nonlit.js` mountNonlit 扩张子记录（A0334）；登记另见
  `plugins/dsh-engine/PROVENANCE.md` P02-W14 节。
