## P13-W15 备份与恢复

doc-bridge（https://github.com/QAyong/doc-bridge，0.7.0，af35c33d57f2d559584040d1ab7b68596a7ed8c4，AGPL-3.0），原目录无单独许可，仓根 LICENSE、NOTICE 原样存于 workspace/upstream/doc-bridge/backup-sync/LICENSE.txt 和 NOTICE。2026-12-13 复制后适配与整合如下。

- apps/buddy/platform/sync/SyncAdapter.ts 的 readLimitedResponse 用于有上限的目录响应，归档流式读写。
- apps/buddy/platform/sync/WebDavAdapter.ts 的 WebDavAdapter 及 apps/buddy/electron/main/sync/SyncHub.ts 的互斥、取消、传输错误处理接入 workspace/backup-sync.js。改为 JS、注入 W10 固定地址运输及本机密钥接口，限定专有 backups/ 目录，临时对象经 MOVE 发布，复用本机完整归档。
- 沿用 W10 的 workspace/web-network.mjs，仅受控 WebDAV 读档使用流响应。外发授权、HTTPS、私网隔离仍有效。
- doc-worker 无许可，未复制原件。workspace/maintenance.js 独立依现 video.js、video/adapters.js、video/main/services/video/videoDigestCache.js 明确路径和文件格式实现。退出、迁移及恢复沿 Juscite 原逻辑扩展。
- 保留 AGPL-3.0 义务，分发与网络服务前核实许可及相应源码提供安排。
