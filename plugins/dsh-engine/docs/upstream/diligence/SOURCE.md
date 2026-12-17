# diligence · M&A Diligence 列资产（P06-W02 / U0167）

- 来源仓库：`diligence`（`<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/diligence/20261206_克隆/diligence`，Apache-2.0；仓库根 `LICENSE` 原样复制为 `LICENSE.txt`）。
- 原件：`corporate-legal/skills/tabular-review/references/ma-diligence-columns.md` 的 `schema.columns` 段（21 标准列 + 6 快速列；快速列 = counterparty / effective_date / term / change_of_control / assignment / termination_for_convenience）。
- 转换件：`ma-diligence.json` 为机械转换的列资产：`columns` 为标准 21 列、`quick.columns` 为快速 6 列，列键与 mike-workflows `table-columns.yaml` 同构（`index`/`name`/`format`/`prompt`/`tags?`）。类型映射：`verbatim`→`text`、`date`→`date`、`duration`→`text`、`currency`→`monetary_amount`（金额+币种）、`classify`→`tag`（`options` 原序转为 `tags`）；`label` 原值作 `name`，`prompt` 原值逐字保留，`id` 仅作转换溯源不入列键。
- 本地使用：`importWorkflowColumns({ assetId: 'diligence/ma-diligence' })` 与 `{ assetId: 'diligence/ma-diligence-quick' }` 读该 JSON，先过同一 `validateWorkflowColumns` 校验器再入库。
- 许可保留：Apache-2.0，`LICENSE.txt` 原样保留。来源总登记见 `plugins/dsh-engine/PROVENANCE.md` P06-W02 节。
