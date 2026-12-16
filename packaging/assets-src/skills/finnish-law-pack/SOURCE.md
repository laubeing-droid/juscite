# 来源登记（P06-W56 批量导入）

- 来源仓库：`mike-workflows`（MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`）
- 来源版本：HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`
- 原路径：`assistant-workflows/finnish-law-pack/`
- 改了什么：整目录逐字节复制（SKILL.md + references/ + templates/ + assets/ 全保，原 frontmatter version/author/license/source-revision 未改）；仅两处导入适配——①不复制 pack.yaml（见下）；②按许可义务补 LICENSE.txt、本 SOURCE.md 登记文件（非上游内容）。方法本身不触发签章/递交。
- 许可：MIT（本目录 LICENSE.txt = mike-workflows 仓库根 LICENSE 全文）

- **pack.yaml 处置**：原 pack.yaml 不导入产品资产面（施工单口径「只归 sources 目录记录」），原文如下备案：

```yaml
$schema: "../../workflow-schema/pack.schema.yaml"
id: "finnish-law"
title: "Finnish Law Pack"
description: "Finnish legal workflows covering 24 practice areas: contracts, employment, disputes, administrative law, real estate, family and inheritance, criminal law and procedure, tax, corporate, IP, competition, consumer, insolvency, public procurement, data protection, AI regulation, immigration, environmental law, legislative drafting, and Finnish legal language. Workflow instructions are in Finnish; adapted from the open-source diligence-finland collection."
publisher:
  name: "Aku Nikkola"
  url: "https://akunikkola.github.io/diligence-finland/"
license: "MIT"
version: "1.0.1"
jurisdiction: "Finland"
source:
  repo: "https://github.com/akunikkola/diligence-finland"
  url: "https://akunikkola.github.io/diligence-finland/"
workflows:
  - "administrative-decision"
  - "public-access-to-documents"
  - "administrative-appeals"
  - "trade-secrets"
  - "trademarks-and-trade-names"
  - "copyright-law"
  - "bankruptcy-proceedings"
  - "insolvency-assessment"
  - "debt-collection"
  - "procurement-planning"
  - "procurement-decision-and-appeals"
  - "tender-documents"
  - "document-quality-review"
  - "finnish-legal-writing"
  - "practice-profile-setup"
  - "case-law-summary"
  - "finnish-legal-research"
  - "plain-language-explanation"
  - "finnish-language-and-style"
  - "document-table-comparison"
  - "new-matter-intake"
  - "linguistic-rights-and-obligations"
  - "legal-language-translation"
  - "housing-company-law"
  - "housing-transactions"
  - "real-property-transactions"
  - "lease-agreements"
  - "competition-compliance"
  - "restraints-of-competition"
  - "merger-control"
  - "distance-selling-and-withdrawal"
  - "consumer-sales-defect-liability"
  - "consumer-disputes-and-collection"
  - "government-bill-drafting"
  - "legislative-drafting-guide"
  - "legislative-process-guide"
  - "statutory-language-guide"
  - "consultation-statement-drafting"
  - "securities-markets"
  - "anti-money-laundering"
  - "financing-and-security-interests"
  - "marriage-and-division-of-property"
  - "guardianship-and-power-of-attorney"
  - "child-custody-and-maintenance"
  - "inheritance-and-wills"
  - "statement-of-claim"
  - "appealing-a-judgment"
  - "evidence-and-burden-of-proof"
  - "damages-and-tort-liability"
  - "key-criminal-offences"
  - "sentencing"
  - "criminal-liability-fundamentals"
  - "injured-party-rights"
  - "criminal-investigation-and-coercive-measures"
  - "prosecution-and-defence"
  - "contract-drafting"
  - "contract-risk-review"
  - "ai-system-classification"
  - "ai-act-compliance"
  - "ai-act-obligations"
  - "data-subject-requests"
  - "data-protection-assessment"
  - "privacy-notice"
  - "employment-contract"
  - "employment-termination"
  - "change-negotiations"
  - "eu-and-family-based-residence"
  - "employer-immigration-obligations"
  - "work-based-residence-permits"
  - "value-added-tax"
  - "tax-procedure-and-appeals"
  - "corporate-taxation"
  - "shareholders-agreement"
  - "corporate-governance"
  - "corporate-restructurings"
  - "zoning-and-construction"
  - "environmental-permits-and-supervision"
  - "environmental-liabilities"
```

## P12-W91

沿用上述 mike-workflows 20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1 的 assistant-workflows/finnish-law-pack/finnish-legal-research/SKILL.md，保留原文、署名及包内 LICENSE.txt，仅在技能末尾追加「本仓接线」。芬兰官方来源导航不收录法规正文。

P12-W04 补充：contract-risk-review/SKILL.md 只增加顶层 id: fi-contract-risk-review，避免与中文合同审查同号，路径及正文不变。
## P13-W45 改动登记（2026-12-17）

- 全部成员 SKILL.md frontmatter 追加一行 jurisdiction: "fi"（U0106 管辖区标签；仅此一行，其余字节未动）。索引与使用边界见 ../jurisdiction-packs/README.md。
