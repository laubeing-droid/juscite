# P13-W05 下载管理器与 OSS 直传桥（desktop-helpers阅卷原件适配）

- 来源仓库：`juscite-desktop-helpers阅卷-261205-v1.1.13`
- 许可证：**UNLICENSED / NONE**（源仓库无许可文件＝未授予复制权；按 #60 业主令直接保留，不得改标为 MIT；对外发布须另获著作权人书面授权）
- 原路径：`source/electron/bridge/{constants,download-checkpoint,download-failure,download-manager,download-relocation,download-resolver,download-stream,download-target,net,state,upload}.cjs` + `source/electron/diagnostics/` + `source/shared/diagnostics/protocol-v2.cjs`
- 改造说明：
  - `upload.cjs` 仅修两处：`putFileToUrl` 的 `fetch` 显式加 `redirect: 'error'`（302 重定向到内网直接拒且零后续请求）；请求前经注入的 `options.authorize(uploadUrl)` 逐请求授权（未授权域零请求）。保留 `shouldRetry`（5xx 最多 3 次，4xx 不重试）。
  - 其余文件原样复制，由 `workspace/transfers.js` 注入 `safeStorage`、`dataDir`、`authorize`、`fetchExternal` 端口。
