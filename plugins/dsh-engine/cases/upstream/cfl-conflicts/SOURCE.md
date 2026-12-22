# SOURCE — diligence `conflicts & company profile`（P12-W11 / A0435, A0352）

- 来源仓库：`diligence`（`<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/diligence/20261206_克隆/diligence`）
- 原文件路径：`litigation-legal/matters/_log.yaml`、`references/company-profile-template.md`、`LICENSE`
- 许可证：**Apache License 2.0**（原文见本目录 `LICENSE.txt`）
- 适配实现：
  - `_log.yaml:33` `override{by,date,rationale}` 永久留痕语义并入 `plugins/dsh-engine/cases/registry.js` `resolveConflict`（追加 `conflict.override-record` 审计事件）。
  - `company-profile-template.md` 章节语义扩充 `CLIENT_PROFILE_FIELDS` 九项可选公司维度字段及逐字段 `meta.{source,verifiedOn}`。
