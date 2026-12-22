# SOURCE — case-access-ref `templateInterview`（P02-W52 / A0090）

- 来源仓库：`case-access-ref`（`<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/case-access-ref/20261206_克隆/case-access-ref`）
- 原文件路径：`backend/src/lib/templateInterview.ts`、`LICENSE`
- 许可证：**GNU Affero General Public License v3.0（AGPL-3.0）**（原文见本目录 `LICENSE.txt`；**不得重新标注为 MIT**）
- 本目录文件：
  - `templateInterview.ts`：原件逐字节副本
  - `LICENSE.txt`：来源仓库根 `LICENSE` 逐字节副本
- 适配实现：`plugins/dsh-engine/docs/template-interview.js`（TS→JS 完整转写；`normalizeFieldName` 改为 Unicode 优先的 `normalizeFieldId` 以避免中文字段名碰撞；持久化切为 `docs.db` 同库 `template_interviews` 表；保留必填不可 skip、一次多 key 回答、取消保留已收字段与完成幂等创建单个 `documentId`）。
