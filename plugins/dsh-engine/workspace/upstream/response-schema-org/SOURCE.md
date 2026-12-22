# P14-W54 response-schema 组织生命周期许可来源

- 来源仓库：`response-schema`（`20261206_克隆/response-schema`）
- 识别许可：**AGPL-3.0**（原仓库根 `LICENSE.md` 逐字节复制为本目录 `LICENSE.txt`，**不得改标为 MIT**）
- 参考/转写文件：
  - `lib/response-schema_doc/organisation/enterprise.ex`（组织生命周期、controlled 流程）
  - `lib/response-schema_doc/organisation/organisation.ex`
  - `lib/response-schema_doc/user/account.ex`（`current_org_id` 切换语义）
- 落点：`plugins/dsh-engine/workspace/organizations.js`（不照搬 30 天自动销毁；删除仅归档指定组织根）
