# 来源登记（P06-W56 批量导入）

- 来源仓库：`mike-workflows`（MIT；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows`）
- 来源版本：HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`
- 原路径：`assistant-workflows/deal-redux/`
- 改了什么：整目录逐字节复制（SKILL.md + references/ + templates/ + assets/ 全保，原 frontmatter version/author/license/source-revision 未改）；仅两处导入适配——①不复制 pack.yaml（见下）；②按许可义务补 LICENSE.txt、本 SOURCE.md 登记文件（非上游内容）。方法本身不触发签章/递交。
- 许可：MIT（本目录 LICENSE.txt = mike-workflows 仓库根 LICENSE 全文）

---

## P04-W10 适配追加（2026-12-17）

- P06-W56 已整目录逐字节复制本方法（MIT）；P04-W10 在该原件上追加三节：
  「现仓工具接线（P04-W10 适配）」「库存来源与 response 列（P04-W10 适配）」
  「未检对象如实列明（P04-W10 适配）」——工具名接线到现真实工具
  （docx_read / docx_comments / contract_compare / /docx/changes / /docx/tracked-changes），
  response 列恒空、第二轮才对位置重复/让步/新增、inventory 覆盖不了的逐项列未检
  不凑 0。原 95 行方法正文未改动。
- 红线归约纯函数实现落 `plugins/dsh-engine/docs/review-delivery.js`
  （buildNativeInventory/clusterPositions/reconcileCounts/onePageTable），
  登记见 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P04-W10」节。
