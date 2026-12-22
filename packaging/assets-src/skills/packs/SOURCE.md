# 来源登记（P14-W70，U0100 10 份工作流方法 pack 资产）

- 来源仓库：`mike-workflows`（MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`）
- 许可：MIT（见同目录 `LICENSE.txt`，自仓库根原样复制）
- 导入范围：原仓库共 10 份 `pack.yaml` 目录（`assistant-workflows/` 6 份 + `tabular-review-workflows/` 4 份，以原目录实际清单为准；未复制任何 pack 执行器）：
  - `assistant-workflows/china-pipl-pack/pack.yaml`
  - `assistant-workflows/eu-ai-governance-pack/pack.yaml`
  - `assistant-workflows/eu-gdpr-pack/pack.yaml`
  - `assistant-workflows/finnish-law-pack/pack.yaml`
  - `assistant-workflows/german-liquidity-planning-pack/pack.yaml`
  - `assistant-workflows/legal-verification-pack/pack.yaml`
  - `tabular-review-workflows/au-digital-pack/pack.yaml`
  - `tabular-review-workflows/finnish-law-pack/pack.yaml`
  - `tabular-review-workflows/polish-law-pack/pack.yaml`
  - `tabular-review-workflows/sg-digital-pack/pack.yaml`
- 改动说明：仅在每份复制的 `pack.yaml` 文件头追加一行 `# source: mike-workflows/<category>/<pack>/pack.yaml` 来源注释，其余字段与成员引用相对路径原样保留。未配置远端连接器时仅作为本地可选资产展示，漏成员显具体 Skill 名且不标注为可运行。
