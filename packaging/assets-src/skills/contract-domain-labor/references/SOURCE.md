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

---

## P02-W59 补记（2026-12-10）

- 复制件追加：
  - `hiring-review.md` ← 原路径
    `employment-legal/skills/hiring-review/SKILL.md`（成员 A0329 入职审查）。
  - `policy-drafting.md` ← 原路径
    `employment-legal/skills/policy-drafting/SKILL.md`（成员 A0330 政策起草州补丁分层）。
  两者同上仓锚 `4a6c651889c9`（本包开工时实跑 `git rev-parse HEAD` 复核一致）。
- 改了什么（两件同法）：
  1. frontmatter 加 `user-invocable: false`（references 由宿主技能加载，不单独触发）；
  2. frontmatter 之后、正文之前插 P02-W59 Juscite 适配注记（blockquote）：来源仓库/
     commit/原路径/改动说明＋名词映射（实践级上下文→本技能目录与主审查技能、出件→docs
     插件文书、研究连接器→本仓引证核验面）＋待核标注（法域表与各国静态法描述
     [TO VERIFY / 待核]，未经当前核验不作法律判断）＋五步 covered/unknown/not_applicable
     保分母（hiring）＋不因总部或模板自动加 at-will（hiring）＋三层纪律/州表示例非规则/
     免责声明非普适/交叉引用可回查（policy）。**其余正文逐字保留**（本包核验脚本
     VERBATIM-ALL-PASSED：目标正文与源正文逐字节一致）。
- `LICENSE.txt`（Apache-2.0，P02-W14 已置）原样保留；产品代码落点与登记另见
  `plugins/dsh-engine/PROVENANCE.md` P02-W59 节。

## P08-W05 工时问答

wage-hour-qa.md 来自 diligence 4a6c651889c97cc9140580363c73e0eb17379c2b 的 employment-legal/skills/wage-hour-qa/SKILL.md，Apache-2.0。保留实务核对和问答结构，去掉独立插件触发和专用配置加载，改为当前授权事项与本机计算器，增加适用性及美法假设核验提醒。根 LICENSE 与本目录 LICENSE.txt 相同；该来源根未见 NOTICE。

## P04-W13 补记（2026-12-23）

- 复制件追加（同上仓锚 `4a6c651889c9`，**Apache-2.0**，`LICENSE.txt` 原样保留）：
  - `termination-review.md` ← `employment-legal/skills/termination-review/SKILL.md`（成员 `A0328` 解雇审查）。改动：frontmatter 增 `user-invocable: false`，正文前插 Juscite 适配注记（已发生/计划分范围、禁通用化美国 at-will/OWBPA/21/45 天、未知项不标 clear、清单缺起算事实保 unknown、Go/No-go 不执行终止关系），其余全文逐字保留。
  - `handbook-updates.md` ← `employment-legal/skills/handbook-updates/SKILL.md`（成员 `A0331` 手册更新四查）。改动：frontmatter 增 `user-invocable: false`，正文前插 Juscite 适配注记（复用 `P03-W02` diff 不另写引擎、四查可定位与串号检出、减少承诺仅列法律待核不阻止编辑、发布勾选≠员工确认），其余全文逐字保留。
