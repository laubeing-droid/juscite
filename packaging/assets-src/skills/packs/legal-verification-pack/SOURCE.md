# 来源登记（P12-W02，A1018/A1012 随包 pack）

- 来源仓库：`mike-workflows`（MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`）
- 来源版本：HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`
- 原路径：`assistant-workflows/legal-verification-pack/`
- 改了什么：整目录逐字节复制（pack.yaml + adversarial-legal-review / judicial-first-impression / opposing-counsel-attack / output-scoring 四个成员目录，SKILL.md 全保）。pack.yaml 保持原位作**来源元数据**（$schema/license/source.repo/version 1.0.0 原样；不当运行时 manifest，required_connectors 缺失只展示缺口说明，不自动装连接器）；A1012 差异按 pack.schema.yaml 的 source.ref 字段补一行来源 commit（既有字段不动）。四个成员 SKILL.md frontmatter metadata 节点**原件已带** `mike-availability: "add-on"`（workflow-metadata.schema.yaml 定义的 availability 字段），按施工单「pack 成员强制 add-on」的意图即由该行承担，未另加第二种拼写的 `availability:` 键（避免同一事实两处真源）；本目录另补本 SOURCE.md 登记文件（非上游内容）。方法本身不触发签章/递交。
- 许可：MIT（本 pack 无独立 LICENSE 文件，随包走 `packaging/scripts/workflow-schema/LICENSE.txt` = mike-workflows 仓库根 LICENSE 全文）
- 附注：本目录与 `packaging/assets-src/skills/legal-verification-pack/`（P06-W56 批量导入、无 pack.yaml）并存；P12-W02 按 A1018 口径复制到 packs/ 子树并带 pack.yaml，两处均保持原样、互不覆盖。
