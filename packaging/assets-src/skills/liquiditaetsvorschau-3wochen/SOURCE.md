# 来源登记（P02-W56，U0104 悬空引用回填·三周流动性预测技能）

- 来源仓库：`claude-fuer-deutsches-recht`（Klotzkette，Apache-2.0；原件备于 `<local>/1.法律工作区/竞品情报工作区/流程/代码精读-20261206/施工方案-逐条归位/补读源码/德国现金流缺项原件/`，固定 commit `321acb33f650c3f277d97bd6bdffff026065acb5`）
- 原路径：`liquiditaetsplanung/skills/liquiditaetsvorschau-3wochen/SKILL.md`
- 改了什么：整目录逐字节复制（`cmp` 实测一致；固定 commit 的该目录只有 SKILL.md 一件——施工单括注的 assets/、werkzeuge/ 子目录上游固定 commit 本就没有，assets/ 在 liquiditaetsplanung 顶层、werkzeuge/ 属其他插件，未虚构搬运）；按许可义务补 LICENSE.txt（=仓库根 LICENSE 全文）与本 SOURCE.md（非上游内容）。
- 用途边界：本方法是 3 周短期流动性预测（§ 17 InsO 周口径），不拿 13 周 forecast 改名顶替；默认中国案件不自动触发德国 10%/3 周判断，只在用户显式点名该技能时经现 Skills/calc/表格导出入口使用。SKILL.md 内 `../../references/…` 相对引用指向原仓库 liquiditaetsplanung/references/（原仓自有面，未随本目录搬运，如实登记不冒称已在包内）；`assets/excel/…` 模板在原仓 liquiditaetsplanung/assets/excel/（同上未搬运）。同 pack 的 `german-liquidity-planning-pack/kaltstart-triage` 与 `liquiditaetsvorschau-3-6-12-monate` 对本技能名的引用由此回真实本地目录。
- 许可：Apache-2.0（本目录 LICENSE.txt = 来源仓库根 LICENSE 全文）；不把本目录标成 MIT 或其他宽许可。
