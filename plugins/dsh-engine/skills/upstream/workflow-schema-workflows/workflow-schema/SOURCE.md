# 来源登记（P06-W56，U0111）

本目录是 `workflow-schema-workflows/workflow-schema` 校验原件的**直接复制**，随已选原 schema 用于
skills 资产构建/导入包准备（构建前四步：metaschema/frontmatter/columns/pack）；不在
runtime 常驻，不加每次模型调用验证中间件。

- 来源仓库：`workflow-schema-workflows`（Apache-2.0；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/workflow-schema-workflows`）
- 来源版本：HEAD `39a806580fc5dcfd5605e564a62a5dd98855f2ca`（2026-10-27）
- 原路径：`workflow-schema/validate-workflows.py`、`workflow-schema/workflow_validation.py`
  （随件；validate-workflows.py 第 9 行 `from workflow_validation import …` 为硬导入依赖，
  施工单随件清单未点名，按最直接方式补齐）、`workflow-schema/pack.schema.yaml`、
  `workflow-schema/table-columns.schema.yaml`、`workflow-schema/workflow-metadata.schema.yaml`、
  `workflow-schema/tabular-review-instructions.md`
- 改了什么：零改动逐字节复制（复制后 `diff` 逐位核验全同）。原目录无 LICENSE/NOTICE，
  按许可义务把仓库根 LICENSE（Apache-2.0）全文复制为 `LICENSE.txt`、NOTICE 复制为 `NOTICE.txt`。
- 用法（`skills/package.json` scripts.check:workflows）：
  `python -X utf8 upstream/workflow-schema-workflows/workflow-schema/validate-workflows.py --schema-dir upstream/workflow-schema-workflows/workflow-schema`
- 边界（U0102/U0111 原账）：JSON-Schema 实例校验（错 publisher 类型、非法 format 的
  schema 步、maxLength）依赖 CI 的 check-jsonschema 四步（validate.yml:33-62），本机未安装
  即未跑，不写已跑；本复制件对 metadata/publisher 只做存在性与字符串类型检查。
  `generate-tabular-skills.py` 不复制（会改写原 SKILL，不纳入产品脚本）。
