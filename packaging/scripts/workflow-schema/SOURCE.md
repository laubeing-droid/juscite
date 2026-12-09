# 来源登记（P12-W02，Mike 工作流资产工具链构建面）

- 来源仓库：`mike-workflows`（MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`，HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`）
- 来源路径：`workflow-schema/`
- 随包原件（照搬）：
  - `tabular-review-instructions.md` — canonical 七条单一真源，整篇原文；
  - `workflow-metadata.schema.yaml` — frontmatter schema 原件，整篇原文（导入校验与 generate 双侧共用真源）；
  - `test_workflow_validation.py` — 原 7 个测试整篇复制（只跑合成临时文件）；
- 复制后适配（其余逐字保留，文件头有逐件说明）：
  - `generate-tabular-skills.py` — ROOT 改指 `packaging/assets-src/skills`（rglob 全子树、只处理 frontmatter 带 table-columns 的技能）、显式 UTF-8、Instructions 替换改 lambda 保反斜线、校验先于写入；
  - `workflow_validation.py` — validate_docx 结果文案末尾固定追加「（仅结构检查，不代表 Word 可打开）」；新增 DEFAULT_ROOT 与 main（引用↔资产双向对账 + ZIP 最低结构检查，规则取自母本 validate-workflows.py:139-174）；
  - `validate-workflow-assets.py` — 取母本 validate-workflows.py:25-32 的 6 条中立性 regex，扫描 packs/ 全树 + --mike-root 母本对照树；
- 非上游文件：`LICENSE.txt`（= mike-workflows 仓库根 LICENSE 全文，原目录无 LICENSE 文件故按许可义务以 LICENSE.txt 落名）、本 SOURCE.md。
- 同源另一实例：`plugins/dsh-engine/skills/upstream/workflow-schema-workflows/workflow-schema/`（workflow-schema-workflows，Apache-2.0，P06-W56/U0111 登记）是同一生成器的第二母本实例；本目录不复制第二份脚本，workflow-schema 差异只体现在其资产 Instructions 的 Notes 段保留（G028 并入验收）。
