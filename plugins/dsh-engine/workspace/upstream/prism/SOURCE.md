# P14-W03 协作权限矩阵（case-access-ref 原件适配）

- 来源仓库：`case-access-ref`
- 提交：`fdb81bc0e66b3a8cfbe4437eab07287b769def8a`
- 原路径：`backend/src/modules/access/access.matrix.ts`
- 目标路径：`plugins/dsh-engine/workspace/upstream/prism/access.matrix.js`
- 许可证：**AGPL-3.0**（全文见同目录 `LICENSE.txt`；不得改标为 MIT）
- 改造说明：仅做机械 TS→JS 适配（删除 TS 类型标注与 `./access.types.js` type-only import，补 JSDoc）；`documentAccessAllows`、`documentRequiredRole`、`accessAllows`、`accessDenialReason` 与全部角色/动作/锁集合语义逐字保留。
- 另有行为参照（未复制源码）：
  - `review-anchor` `backend/src/lib/access.ts:8`、`backend/src/routes/projects.ts:97`（AGPL-3.0）：A0124 三路继承授权顺序/email 归一与 A0040 名册三态语义归入 `workspace/team-access.js` 与 `workspace-client.js`。
  - `OpenContracts` `opencontractserver/annotations/models.py:1523`、`shared/Managers.py:373`（MIT）：A0563 对象级权限投影语义归入 `cases/index.js`。
  - `court-directory-org` `BulkEditCasePermissions.java:695`（AGPL-3.0）：批量授权逐案事务面板语义归入 `cases/index.js` 与 `cases/client/cases-client-source.js`。
- 强著佐权义务：对外分发或联网提供服务前，须核对 AGPL-3.0 相应源码提供与同许可义务，或另获作者授权。
