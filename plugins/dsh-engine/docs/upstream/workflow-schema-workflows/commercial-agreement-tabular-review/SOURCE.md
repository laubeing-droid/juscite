# workflow-schema-workflows · commercial-agreement-tabular-review 列资产（P06-W02 / G008）

- 来源仓库：`workflow-schema-workflows`（`<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/workflow-schema-workflows`，Apache-2.0；仓库根 `LICENSE` 与 `NOTICE` 原样复制为 `LICENSE.txt`、`NOTICE.txt`）。
- 原件：`tabular-review-workflows/commercial-agreement-tabular-review/table-columns.yaml` → `table-columns.yaml`（整文件逐字节原样复制，sha256 `1f035c292e3202e69cbc026fd04d312a766e0b8a30e32d54b1247eeaf56b7c0a`，18 列，index 0–17）。
- 派生件：`table-columns.json` 为该 YAML 的机械预编译（根键 `$schema` / `columns` 与列字段 `index`/`name`/`format`/`prompt` 原值不变），供无 YAML 解析器依赖的 Node 运行时直接 `import`；校验仍走 `matrix.js` 的 `validateWorkflowColumns`。
- 本地使用：`importWorkflowColumns({ assetId: 'commercial-agreement-tabular-review' })` 读 `table-columns.json`，作为审查矩阵的预置列组。
- 许可保留：Apache-2.0，`LICENSE.txt` / `NOTICE.txt` 原样保留；本目录不标宽许可。来源总登记见 `plugins/dsh-engine/PROVENANCE.md` P06-W02 节。
