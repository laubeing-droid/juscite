# SOURCE — court-directory-org `CourtService`（P12-W11 / A0401）

- 来源仓库：`court-directory-org`（`<local>/1.法律工作区/竞品情报工作区/产品/juscite线/2-观察/court-directory/20261206_克隆/court-directory-org`）
- 原文件路径：`court-directory-server/court-directory-server-ejb/src/main/java/com/jdimension/court-directory/services/CourtService.java`、`LICENSE`
- 许可证：**GNU Affero General Public License v3.0（AGPL-3.0）**（原文见本目录 `LICENSE.txt`；**不得重新标注为 MIT**）
- 适配实现：`plugins/dsh-engine/cases/courts.js`（转写 `getCourtsByScope`/`deactivateCourt` 与字段面；职能与地域分字段存，管辖来源单列 `source_note`，不搬 `byClaimValue` 金额分界）。
