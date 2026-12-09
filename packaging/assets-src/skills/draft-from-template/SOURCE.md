# 来源登记（P06-W56 批量导入）

- 来源仓库：`workflow-schema-workflows`（Apache-2.0；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/workflow-schema-workflows`）
- 来源版本：HEAD `39a806580fc5dcfd5605e564a62a5dd98855f2ca`
- 原路径：`assistant-workflows/draft-from-template/`
- 改了什么：整目录逐字节复制（SKILL.md + references/ + templates/ + assets/ 全保，原 frontmatter version/author/license/source-revision 未改）；仅两处导入适配——①不复制 pack.yaml（见下）；②按许可义务补 LICENSE.txt 与 NOTICE.txt、本 SOURCE.md 登记文件（非上游内容）。方法本身不触发签章/递交。
- 许可：Apache-2.0（本目录 LICENSE.txt = workflow-schema-workflows 仓库根 LICENSE 全文，NOTICE.txt 随件保留）
- P02-W54 修改：SKILL.md「Instructions」第一段把泛称 file-copy 工具改为现 docs copy-template 入口（`POST /api/juscite-docs/documents/copy-template`，`sourceDocId`+`revision`；同参模式也在 docx import 工具上）；原 frontmatter 与其余指令未改（P06-W56 的逐字节复制基线之上只动这一段）。
