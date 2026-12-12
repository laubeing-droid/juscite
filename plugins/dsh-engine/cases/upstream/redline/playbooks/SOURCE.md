# SOURCE — redline 五套立场规则原件（P04-W04 / A0104）

- 来源仓库：redline（`<local>/1.法律工作区\竞品情报工作区\产品\juscite线\1-关注\redline\20261206_克隆\redline`，GPL-3.0）
- 来源路径：`redline/playbooks/playbook-{dpa,engagement-letter,nda,saas-msa,services-agreement}/SKILL.md`
- 目标路径：本目录同名子目录 `SKILL.md`（整文件逐字节复制，`cmp` 逐一核对一致；未改动）
- 许可：GPL-3.0（本目录各子目录内 `LICENSE.txt` = 该仓库根 LICENSE 全文原样复制；原件目录原无 LICENSE 文件）
- 取用说明：五套规则作为**内置只读立场规则原件**入库（`builtin=1`，`source='redline'`），
  `preferred/fallback/when/floor/rationale` 与 frontmatter 署名（version/last-reviewed）经
  `parsePlaybook` 结构化进 `rules_json`，全文另存 `body_md` 不丢字。全部规则不做中国强制法
  改写；外国法/市场数值只作规则立场展示。
- 改动：无（零改动复制；行为适配在 cases/playbooks.js 本包节登记，见 plugins/dsh-engine/PROVENANCE.md）。
