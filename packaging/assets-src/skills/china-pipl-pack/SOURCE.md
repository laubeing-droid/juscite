# 来源登记（P06-W56 批量导入）

- 来源仓库：`mike-workflows`（MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`）
- 来源版本：HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`
- 原路径：`assistant-workflows/china-pipl-pack/`
- 改了什么：整目录逐字节复制（SKILL.md + references/ + templates/ + assets/ 全保，原 frontmatter version/author/license/source-revision 未改）；仅两处导入适配——①不复制 pack.yaml（见下）；②按许可义务补 LICENSE.txt、本 SOURCE.md 登记文件（非上游内容）。方法本身不触发签章/递交。
- 许可：MIT（本目录 LICENSE.txt = mike-workflows 仓库根 LICENSE 全文）

- **pack.yaml 处置**：原 pack.yaml 不导入产品资产面（施工单口径「只归 sources 目录记录」），原文如下备案：

```yaml
$schema: "../../workflow-schema/pack.schema.yaml"
id: "china-pipl"
title: "China PIPL Pack"
description: "English-language Personal Information Protection Law workflows for PRC practice: outbound-transfer path selection under PIPL Articles 38-40 and the 2024 Cross-border Data Flow Provisions, personal-information protection impact assessment under Articles 55-56, individual rights requests under Articles 44-50, and incident notification under Article 57. Every workflow produces drafts for human review; filing, notifying, signing, and sending stay with the lawyer."
publisher:
  name: "Xing Peng"
  url: "https://github.com/245678000000"
license: "MIT"
version: "1.0.0"
practice: "Data Protection"
jurisdiction: "People's Republic of China"
workflows:
  - "pipl-cross-border-triage"
  - "pipl-impact-assessment"
  - "pipl-individual-rights-requests"
  - "pipl-incident-notification"
```
## P13-W45 改动登记（2026-12-17）

- 全部成员 SKILL.md frontmatter 追加一行 jurisdiction: "cn"（U0106 管辖区标签；仅此一行，其余字节未动）。索引与使用边界见 ../jurisdiction-packs/README.md。
