# 来源登记（P06-W56，U0102/U0111 共同原件复制件）

本目录是 `validate-workflows` 工作流 schema 校验器的**开发检查复制件**，只按本次所用子集在
构建/导入前使用，不进 runtime 常驻，不加每次模型调用验证中间件。

- 来源仓库：`workflow-schema-workflows`（Apache-2.0；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/workflow-schema-workflows`）
- 来源版本：HEAD `39a806580fc5dcfd5605e564a62a5dd98855f2ca`（2026-10-27）
- 原路径：`workflow-schema/validate-workflows.py`、`workflow-schema/workflow_validation.py`、
  `workflow-schema/test_workflow_validation.py`，以及随件 schema/canonical 四件
  （pack.schema.yaml、table-columns.schema.yaml、workflow-metadata.schema.yaml、
  tabular-review-instructions.md——validate-workflows.py 第 62-67 行从脚本同目录读
  canonical 文本、第 69 行 glob 同目录 `*.schema.yaml`，U0102「保原 schema/canonical
  文本」口径；无此四件脚本即 FileNotFoundError，按最直接方式随件复制）
- 改了什么：零改动逐字节复制（复制后 `diff` 逐位核验全同）。原目录无 LICENSE/NOTICE，
  按许可义务把仓库根 LICENSE（Apache-2.0）全文复制为 `LICENSE.txt`、NOTICE 复制为 `NOTICE.txt`。
- 用法：`python -X utf8 validate-workflows.py`（对脚本上两级目录按 assistant-workflows/
  tabular-review-workflows 原版布局做 metaschema/frontmatter/columns/pack 四步结构检查）；
  `python -X utf8 test_workflow_validation.py`＝原 7 项 unittest 独立测试（含非法 XML 反例）。
- 边界（U0102 原账）：`generate-tabular-skills.py` 会改写原 SKILL，**未纳入本目录**，不用来
  覆盖手工已审方法；JSON-Schema 实例校验（如 pack.yaml 的 publisher 类型、maxLength）依赖
  CI 的 check-jsonschema 四步，本机未安装即未跑，不写已跑；`validate-workflows.py` 对
  metadata/publisher 只做存在性与字符串类型检查，不等同 schema 实例校验。
- 非法 XML 反例：原件中没有独立反例文件，反例由 `test_workflow_validation.py` 的
  `test_rejects_non_zip_file` / `test_rejects_missing_required_member` 内联合成，随测试件保留。
