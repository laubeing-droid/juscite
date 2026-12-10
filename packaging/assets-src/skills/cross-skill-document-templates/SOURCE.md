# 来源登记（P02-W56，U0101 六份 DOCX 模板资产共享位）

- 来源仓库：`mike-workflows`（仓库根 LICENSE=MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`。施工单来源许可表对 mike-workflows 仓整体另记一行「无许可文件（未授予复制权）」——保守登记保留，对外发布前由业主掌握）
- 来源版本：HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`（与 P06-W56 批量导入同版）
- 原路径（六份，各自 `assistant-workflows/<名>/assets/template.docx`）：
  - `assistant-workflows/design-partner-draft/assets/template.docx` → `design-partner-draft/template.docx`
  - `assistant-workflows/design-partner-review/assets/template.docx` → `design-partner-review/template.docx`
  - `assistant-workflows/dpa-draft/assets/template.docx` → `dpa-draft/template.docx`
  - `assistant-workflows/dpa-review/assets/template.docx` → `dpa-review/template.docx`
  - `assistant-workflows/msa-draft/assets/template.docx` → `msa-draft/template.docx`
  - `assistant-workflows/msa-review/assets/template.docx` → `msa-review/template.docx`
- 改了什么：六份原件逐字节复制（`cmp` 实测一致），无任何内容修改；本目录为新建共享资产位（cross-skill-document-templates，本 SOURCE.md 为本仓新写的登记文件，非上游内容）。
- 用途边界：draft/review 共享只读源原件但成果版本分开；原固定免责声明/法域条款不自动覆盖用户指定格式或中国法文稿——模板只在用户显式选择时经现 docs 原件链（copy-template/编辑副本）使用，绝不自动注入。运行时解析/校验入口见 `plugins/dsh-engine/skills/assets.js`（resolveAssetPath/validateSkillPackage，P02-W56）。
- 许可：MIT（随包六份 template.docx 按仓库根 LICENSE=MIT 登记；本资产位不另放 LICENSE.txt——各上游技能目录已有 LICENSE.txt 在档，本位是同源原件的共享副本）。
