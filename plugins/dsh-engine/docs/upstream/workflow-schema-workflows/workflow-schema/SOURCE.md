# workflow-schema-workflows · table-columns 列定义 schema（P06-W02 / A0650）

- 来源仓库：`workflow-schema-workflows`（20261206_克隆快照，Apache-2.0；仓库根 `LICENSE`、`NOTICE` 原样复制为 `LICENSE.txt`、`NOTICE.txt`）。
- 原件：`workflow-schema/table-columns.schema.yaml` → `table-columns.schema.yaml`（整文件逐字节原样复制，sha256 `e303b5d28c98377e4a5f7a767dfb3bb6c7e71aa993ed3873aa2607f4805e2128`）。
- 本地使用：`matrix.js` 的 `validateWorkflowColumns` 照其约束（`additionalProperties:false`、连续 index 0..N-1、唯一 name、7 格式枚举、tag 必带唯一非空 tags、非 tag 禁 tags、prompt 非空）与 `validate-workflows.py:218-260` 循环转写为运行时校验；本文件仅作来源正本随包，不在运行时解析。
- 许可保留：Apache-2.0，`LICENSE.txt` / `NOTICE.txt` 原样保留。来源总登记见 `plugins/dsh-engine/PROVENANCE.md` P06-W02 节。
