# 来源登记（P06-W56 批量导入）

- 来源仓库：`mike-workflows`（MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`）
- 来源版本：HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`
- 原路径：`assistant-workflows/eu-gdpr-pack/`
- 改了什么：整目录逐字节复制（SKILL.md + references/ + templates/ + assets/ 全保，原 frontmatter version/author/license/source-revision 未改）；仅两处导入适配——①不复制 pack.yaml（见下）；②按许可义务补 LICENSE.txt、本 SOURCE.md 登记文件（非上游内容）。方法本身不触发签章/递交。
- 许可：MIT（本目录 LICENSE.txt = mike-workflows 仓库根 LICENSE 全文）

- **排除子目录**：gdpr-records-of-processing（施工单排除清单：已由其他包各自复制接线，不重复导入）

- **pack.yaml 处置**：原 pack.yaml 不导入产品资产面（施工单口径「只归 sources 目录记录」），原文如下备案：

```yaml
$schema: "../../workflow-schema/pack.schema.yaml"
id: "eu-gdpr"
title: "EU GDPR Pack"
description: "English-language GDPR compliance workflows for EU practice: breach notification under Articles 33-34 with the 72-hour clock, DPIA threshold screening and drafting under Articles 35-36, data subject request handling under Articles 12 and 15-22, and records of processing under Article 30. The pack also carries three method workflows: a 41-category contract clause checklist, an explicit legal syllogism scaffold, and mechanical extraction of ECLI, CELEX, and EU citations. Every workflow produces drafts for human review; notification, filing, signing, and sending stay with the lawyer."
publisher:
  name: "MateMatic Solutions"
  url: "https://matematicsolutions.com"
license: "MIT"
version: "1.0.0"
jurisdiction: "European Union"
source:
  repo: "https://github.com/matematicsolutions/awesome-matematic-skills-en"
  url: "https://matematicsolutions.com"
workflows:
  - "gdpr-breach-notification"
  - "gdpr-dpia"
  - "gdpr-data-subject-requests"
  - "gdpr-records-of-processing"
  - "contract-clause-checklist"
  - "legal-syllogism"
  - "legal-citation-extraction"
```
## P13-W45 改动登记（2026-12-17）

- 全部成员 SKILL.md frontmatter 追加一行 jurisdiction: "eu"（U0106 管辖区标签；仅此一行，其余字节未动）。索引与使用边界见 ../jurisdiction-packs/README.md。
