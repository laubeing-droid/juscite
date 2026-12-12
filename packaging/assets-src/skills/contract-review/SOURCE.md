# 来源登记（P03-W10 Track Changes 流水线规则 CSV）

- 来源仓库：`juscite-agentor-ref-261206-v3.0.6`（MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/agentor-ref/juscite-agentor-ref-261206-v3.0.6/`）
- 来源版本：261206 v3.0.6（克隆在档；逐件登记在 `plugins/dsh-engine/PROVENANCE.md` 本包节）
- 原路径：`runtime/app/resources/product-skills/imported/ai-lawyer-contract-review/data/` 下 4 个当前版本 CSV（clause_standards.csv / contract_types.csv / review_checklists.csv / risk_templates.csv；backup/_new 变体不搬，CSV 数量按资产版本=4）
- 目标路径：`packaging/assets-src/skills/contract-review/references/`（同名逐字节复制）
- 改了什么：零改动复制。`review_checklists.csv` 含 PIPL/个人信息跨境检查行（宏观-交易类型「是否涉及数据跨境传输」与宏观-交易程序「标准合同备案」），即 PIPL 检查清单落点；施工单原文写的「doc-heuristics与element-templates原仓资产」经实查两仓均无 CSV/PIPL 独立文件，实际可用资产只有 agentor-ref data/，按实取。
- 许可：MIT（agentor-ref 仓根 LICENSE 在档；本资产为数据 CSV，随目录保留来源说明）
