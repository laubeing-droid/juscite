# mike-workflows · nda-tabular-review 列资产（P06-W02 / A0084 / U0103 / U0163）

- 来源仓库：`mike-workflows`（`<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`，MIT，仓库根 `LICENSE` 原样复制为 `LICENSE.txt`）。
- 原件：`tabular-review-workflows/nda-tabular-review/table-columns.yaml` → `table-columns.yaml`（整文件逐字节原样复制，sha256 `d2200347b5d8aaccdb5ec3c433416ac39aa6d47f7f667829c6b3e1b128fde28b`，9 列，index 0–8）。
- 派生件：`table-columns.json` 为该 YAML 的机械预编译（根键 `$schema` / `columns` 与列字段 `index`/`name`/`format`/`prompt` 原值不变），供无 YAML 解析器依赖的 Node 运行时直接 `import`；校验仍走 `matrix.js` 的 `validateWorkflowColumns`（与 `validate-workflows.py:218-260` 循环同口径）。
- 本地使用：`plugins/dsh-engine/docs/matrix.js` 的 `importWorkflowColumns({ assetId: 'nda-tabular-review' })` 读 `table-columns.json`；源 YAML 仅作来源正本与探针逐列对账。
- 许可保留：MIT，`LICENSE.txt` 为 mike-workflows 仓库根 LICENSE 全文；本目录不标 MIT 之外的其他许可。来源总登记见 `plugins/dsh-engine/PROVENANCE.md` P06-W02 节。
