# SOURCE — response-schema `Vendors`（P12-W11 / A0468）

- 来源仓库：`response-schema`（`<local>/1.法律工作区/竞品情报工作区/产品/juscite线/2-观察/response-schema/20261206_克隆/response-schema`）
- 原文件路径：`lib/response-schema_doc/vendors/vendor.ex`、`LICENSE.md`
- 许可证：**GNU Affero General Public License v3.0（AGPL-3.0）**（原文见本目录 `LICENSE.txt`；**不得重新标注为 MIT**）
- 适配实现：并入 `plugins/dsh-engine/cases/registry.js` 的 `ClientsBookStore`（`supplier` 角色，不另建供应商库；放宽原 2–4 位邮箱 TLD 正则；独立 `vendor_contacts` 表带 CAS 与跨 workspace 拒绝；金额按币种分组不裸加）。
