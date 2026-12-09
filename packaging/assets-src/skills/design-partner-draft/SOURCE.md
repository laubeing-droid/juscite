# 来源登记（P06-W56 批量导入）

- 来源仓库：`mike-workflows`（MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`）
- 来源版本：HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`
- 原路径：`assistant-workflows/design-partner-draft/`
- 改了什么：整目录逐字节复制（SKILL.md + references/ + templates/ + assets/ 全保，原 frontmatter version/author/license/source-revision 未改）；仅两处导入适配——①不复制 pack.yaml（见下）；②按许可义务补 LICENSE.txt、本 SOURCE.md 登记文件（非上游内容）。方法本身不触发签章/递交。
- 许可：MIT（本目录 LICENSE.txt = mike-workflows 仓库根 LICENSE 全文）
- P02-W09 修改：SKILL.md 仅把「复制模板/确定性 DOCX 编辑」两段改绑现 docs 接口（复制模板=POST /api/juscite-docs/documents/copy-template，sourceDocId+revision；编辑=docx_edit 原生 Word 修订 + expected_revision 乐观锁）；并在 frontmatter 后加来源/适配 HTML 注释头。其余方法全文保持 P06-W56 逐字节复制基线未动；assets/template.docx 模板字节原样只读未改。
