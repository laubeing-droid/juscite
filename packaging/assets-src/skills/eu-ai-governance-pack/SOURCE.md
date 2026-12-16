# 来源登记（P06-W56 批量导入）

- 来源仓库：`mike-workflows`（MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`）
- 来源版本：HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`
- 原路径：`assistant-workflows/eu-ai-governance-pack/`
- 改了什么：整目录逐字节复制（SKILL.md + references/ + templates/ + assets/ 全保，原 frontmatter version/author/license/source-revision 未改）；仅两处导入适配——①不复制 pack.yaml（见下）；②按许可义务补 LICENSE.txt、本 SOURCE.md 登记文件（非上游内容）。方法本身不触发签章/递交。
- 许可：MIT（本目录 LICENSE.txt = mike-workflows 仓库根 LICENSE 全文）

- **pack.yaml 处置**：原 pack.yaml 不导入产品资产面（施工单口径「只归 sources 目录记录」），原文如下备案：

```yaml
$schema: "../../workflow-schema/pack.schema.yaml"
id: "eu-ai-governance"
title: "EU AI Governance Pack"
description: "Three workflows for organisations deploying or building AI under EU rules. The AI Act triage runs a system through eight ordered determinations under Regulation (EU) 2024/1689 - definition, prohibited practices, high-risk classification, general-purpose AI, transparency, operator role, obligation map with deadlines - and ends in a triage card for human decision. The NIS2 triage navigates scope and obligations under Directive (EU) 2022/2555, national-transposition question first: sectors, size-cap, essential versus important, the ten risk-management measures, the incident reporting clock, management-body duties, penalty ceilings. The privilege preflight checks a single piece of legal content before it is pasted into an external AI tool, scores five risk factors, and returns a banded SAFE / CAUTION / STOP verdict with a redacted draft where redaction can cure the risk. Every workflow ends in a draft for decision; registration, notification, and sending stay with a human."
publisher:
  name: "MateMatic Solutions"
  url: "https://matematicsolutions.com"
license: "MIT"
version: "1.0.0"
practice: "AI Governance"
jurisdiction: "European Union"
source:
  repo: "https://github.com/matematicsolutions/awesome-matematic-skills-en"
  url: "https://matematicsolutions.com"
workflows:
  - "eu-ai-act-triage"
  - "nis2-compliance-triage"
  - "privilege-preflight"
```
## P13-W45 改动登记（2026-12-17）

- 全部成员 SKILL.md frontmatter 追加一行 jurisdiction: "eu"（U0106 管辖区标签；仅此一行，其余字节未动）。索引与使用边界见 ../jurisdiction-packs/README.md。
