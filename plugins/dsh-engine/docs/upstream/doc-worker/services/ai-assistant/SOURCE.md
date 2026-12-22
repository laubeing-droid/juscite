# SOURCE — doc-worker conversation export

- 来源仓库：`juscite-doc-worker-261205-v1.3.7`
- 原路径：
  - `out-tests/main/services/ai-assistant/conversationExportMarkdown.shared.js`（1–150，原样复制）
  - `out-tests/main/services/ai-assistant/conversationExportService.js`（49–108，薄换注入接口）
- 许可证：**NONE / 无许可文件（未授予复制权；对外发布前须自有授权或另获授权）**
- **禁止**标为 MIT 或其他宽许可。
- 适配说明：移除来源 App DB（`aiAssistantRepository`）与 Electron IPC 依赖；改为接受 `sessions.getCommittedMessagesWithRefs` 注入结果；新增 `assembleConversationMarkdown` 纯装配函数与 `AbortSignal` 取消检查（取消/中断不落半稿）。

## P06-W53 增补（A0980 / A0986 / NONE）

- `out-tests/main/services/ai-assistant/citationBindingService.js` → 同目录 `citationBindingService.js`（内联 `extractMarkerUrlMap`，新增 `verifyQuoteBack` 逐字回核）
- `out-tests/main/services/ai-assistant/answerValidationService.js` → 同目录 `answerValidationService.js`（修三缺陷：列全全部未覆盖 required 含 `partial`、异常返 `degraded` 非 PASS、接 `verifyQuoteBack` 逐字回核与旧版/空 ID 拦截）
- `conversationExportService.js`：修原 `writeFileSync` 失败 `rmSync(targetPath)` 毁旧文件缺陷——改写临时文件 + 失败仅清临时文件 + `export_target_exists` 守卫 + 原子 `renameSync`。
