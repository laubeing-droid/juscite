# doc-worker 案件恢复对话框来源说明（P12-W52 / A0616）

- 来源仓库：`juscite-doc-worker-261205-v1.3.7`（`1-关注/doc-worker/juscite-doc-worker-261205-v1.3.7/source`）
- 原路径：`out-tests/renderer/src/components/cases/CaseRecoveryDialog.shared.js`
- 许可：**NONE / 无许可文件（未授予复制权；按业主口径 #60 保留原件，不得标为 MIT，对外分发前须由业主核查授权）**。
- 说明：`applyPickCancelled` / `applyPickFailure` / `applyPickResult` 三分支纯函数原样保留；服务端目录重连经 `cases/registry.js` `reconnectCaseDirectory` 实现并带 `expectedRevision` CAS 与异案 409 校验。
