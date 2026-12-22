# esign (AGPL-3.0)

- 上游仓库：`esign`（本地克隆 `20261206_克隆/esign`）
- 许可证：**AGPL-3.0**（全文见同目录 [LICENSE.txt](./LICENSE.txt)，不得标为 MIT）
- 涉及原件：`apps/esignServer/utils/workflowUtils.js`（:1-48，`findPlaceholderIndex`、`findPendingPriorSigner`）
- 参考线索（未直接复制）：`apps/esignServer/cloud/parsefunction/pdf/PDF.js:433-450`、`migrationdb/createNormalizedEmailUnqiue.js`、`cloud/parsefunction/ContactBookSignupOtp.js`
- 适配目标：`plugins/dsh-engine/docs/upstream/esign/workflow-utils.js`（P14-W08 / A0221）
- 局部修正：
  1. `findPendingPriorSigner` 新增 `allowedActions = ['Signed']` 参数，显式支持业务配置的 action 集合（如 `['Signed', 'Approved']`）；
  2. `isCompletionRelevant` 排除 `prefill` 与 `viewer`（均不阻塞顺序门）；
  3. 文件头注明「SendinOrder 只排邀请顺序，Strict 才排提交顺序；viewer/prefill 不计入阻塞」。
