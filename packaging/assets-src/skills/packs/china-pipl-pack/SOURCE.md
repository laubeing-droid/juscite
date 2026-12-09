# 来源登记（P12-W02，A1018 随包 pack，中国法 PIPL）

- 来源仓库：`mike-workflows`（MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`）
- 来源版本：HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`
- 原路径：`assistant-workflows/china-pipl-pack/`
- 改了什么：整目录逐字节复制（pack.yaml + pipl-cross-border-triage / pipl-impact-assessment / pipl-incident-notification / pipl-individual-rights-requests 四个成员目录，SKILL.md 全保）。pack.yaml 保持原位作**来源元数据**（$schema/license/version 1.0.0 原样；不当运行时 manifest）；原件无 source 段，A1012 差异按 pack.schema.yaml 补 source 段（repo=母本仓远端 / ref=克隆 HEAD / path=原路径），既有字段不动。四个成员 SKILL.md frontmatter metadata 节点**原件已带** `mike-availability: "add-on"`，未另加第二种拼写的 `availability:` 键（避免同一事实两处真源）；本目录另补本 SOURCE.md 登记文件（非上游内容）。法域内容（PIPL 条文引用）保持原文照搬；正文自带 [TO VERIFY] 逐条核实规则，未适用的中国法规则不伪称已核。
- 许可：MIT（本 pack 无独立 LICENSE 文件，随包走 `packaging/scripts/workflow-schema/LICENSE.txt` = mike-workflows 仓库根 LICENSE 全文）
- 附注：其余四个母本 pack（eu-ai-governance/eu-gdpr/finnish-law/german-liquidity-planning）不随包——外国法资产按 K0278 verify 口径只在明确任务范围下经用户显式导入，不默认注入。
