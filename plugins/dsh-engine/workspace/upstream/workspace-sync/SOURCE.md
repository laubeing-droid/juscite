# P11-W05 上游 workspace-sync 工作空间同步/本机整理原件

来源仓库：juscite-workspace-syncAI-261206-v1.2.3（`<local>/1.法律工作区\竞品情报工作区\产品\juscite线\1-关注\workspace-syncAI\juscite-workspace-syncAI-261206-v1.2.3\source`）。
来源 `package.json` 第 8 行 `"license": "UNLICENSED"`；该 source 目录没有 LICENSE / NOTICE / AUTHOR 文件，故本目录无 LICENSE.txt 可复制，照实记录为 UNLICENSED（不是 MIT，也不得标成宽许可）。按业主 2026-12-08 取材授权照搬并适配；对外分发或发布前由业主掌握授权状态。

随附原文件（`source/src/` → 本目录）：
- `pathnorm.js`：逐字复制（162 行），双模式纯函数未改。
- `localfs.js`：整文件复制并只做三处适配：①剥离未采用的 Electron `shell.trashItem` 自动探测，`_systemTrash()` 恒回 `null`（trash 默认走源 `.workspace-sync-backup/.trash` 回收副本，如实说明未进系统回收站）；②新增 `entryDigests` 导出供 files.js 复核；③`_run/_copyTree/_doOne` 增加可选 `signal/deadline(itemTimeoutMs)` 取消与单件超时检查，超时/取消时清掉未完成目标副本并如实报 `cancelled`/`item_timeout`。
- `syncstore.js`：整文件复制并适配：损坏的 JSON 不再吞成空记录（抛 `sync_store_corrupt`），`flush()` 返回写盘结果并保留 `lastError`，写失败不清 dirty。
- `wsfetch.js`：整文件复制并适配：`putOnce/putFile` 接受 `{authorize, ifMatch}`，每次实际 PUT 前先调 `authorize(hostname)`，带 `If-Match` 与 `signal`，仍按改动前后真实 stat 重传。
- `reconcile.js`：整文件复制（99 行）。
- `sync.js`：按原件 WorkspaceSync 执行器与 held 机制重写为可注入适配（原 `config/vault/Electron` 绑定去掉；单执行器 full>up>down、cursor+pending、mtime/size 后才哈希、每文件 claim、真 AbortSignal、held 同 ETag 只本地改名、只通知一次、换版丢弃旧 held、切根/取消旧 tmp 不写新 scope 保留）。远端协议为 `workspace-sync-compatible-v1`：`changes{since,tracked}`→`{cursor,files}`、`download-urls{relpaths}`→`{files}`、`presign{relpath,file_size,content_type}`→`{put_url,etag,content_type,file_id}`、`files/:id/overwrite-confirm`；每次请求前经注入的当前出站授权。

## P12-W83 增量改动（2026-12-23，仍为 UNLICENSED，不得标为 MIT）
- `syncstore.js`：同库追加 `conflicts` 决策表与 `conflicts/getConflict/setConflict` 方法，兼容不含 `conflicts` 字段的历史记录；保持损坏/不可读/写失败显式状态不吞为空。
- `sync.js`：新增冲突「双版本」（本地 `.workspace-sync-backup/<stem>.conflict-<stamp><ext>` + 云端原名 + `onConflict` + `resolveConflict('local'|'remote'|'rollback')`）、备份不可写具名 `backup_failed`（保 pending 不静默覆盖）、每实际 PUT 前 `_checkAuthorize`（拒绝 0 外发并保 pending）、`PUT_IF_MATCH_FAILED` 具名处理、跨实例同根单执行器锁、`allowedPaths` 范围限定与 URL 获取失败立即原子落盘 `cursor+pending`。
- `wsfetch.js`、`reconcile.js`、`localfs.js`、`pathnorm.js` 未改（保持单份实现与原有语义）。
