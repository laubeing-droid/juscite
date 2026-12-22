# upstream/doc-bridge — 公网运输原件（P13-W10）来源登记

| 来源仓库 | 许可 | 取材方式 | 落点 |
|---|---|---|---|
| doc-bridge（20261206_克隆，`af35c33d57f2d559584040d1ab7b68596a7ed8c4`，2026-12-05，package.json version 0.7.0） | AGPL-3.0 | 取复制原件 | `apps/buddy/platform/network/publicWebTransport.ts`（逐字复制，唯一改动见下）、`apps/buddy/platform/network/LICENSE.txt`（仓根 LICENSE 全文，原目录无许可文件） |
| doc-bridge（同上） | AGPL-3.0 | 复制后适配（接线到现 fetch 与现出站闸） | 副本 `workspace/web-network.mjs`（本仓新写，内部复用原件 publicWebUrl/readResponseBytes/WebError 三导出）、`workspace/index.js`（registerVideo 装配处 fetchExternal 换 guardedFetch） |

## 明细与唯一适配

- `apps/buddy/platform/network/publicWebTransport.ts`：`doc-bridge/apps/buddy/platform/network/publicWebTransport.ts` 逐字复制；**唯一改动**=删除原仓内部包 import `import { WebError } from '../../shared/network/webProtocol'`（施工单点名），WebError 定义（webProtocol.ts 123–133，去掉 zod 的 WebErrorCode 联合类型、code 放宽为 string）随迁本文件并 export（原件里该类本就是导出面）。node 内置 import（node:buffer/node:net）保留；`publicWebUrl`/`readResponseBytes` 函数体零改动（diff 实测：适配块后所有行与原件逐字节全同）。node v26 原生剥类型直接 import（产品已有先例：workspace-client.js→voice/audio.ts、memory/legacy-memory.js→legacy/*.ts）。
- 采纳的原件 guard 语义（对外行为注记）：域名 URL 仅放行 http(s)、无凭据、端口 80/443、公网地址面（私网/保留段/无点名全拒，具名 WEB_URL_BLOCKED 原样传播）；loopback/私网字面量按施工单走 web-network.mjs 私网策略分支（白名单=127.0.0.1 的 R/P 端口，同 client/workspace-client.js localPrivacyUrl「只放行 127.0.0.1」口径）。
- 错误名面（web-network.mjs 新增面，产品小写 snake 风格同 web-research.mjs）：`web_url_blocked`（scheme/凭据/伪造 Host 头）、`web_private_blocked`（非白名单 loopback/私网/重绑定，建连前拒绝）、`web_response_too_large`（>8MiB，由原件 WEB_RESPONSE_TOO_LARGE 换名）、`web_dns_failed`、`web_redirect_blocked`（3xx 不跟随，redirect:'error' 契约）、`web_body_unsupported`、`web_cancelled`。
- 许可义务：AGPL-3.0 强著佐权——对外分发或联网提供服务须以同一许可公开相应源码或另获授权；`LICENSE.txt`（仓根 LICENSE 全文）随本目录保留；不得标成 MIT 或其他宽许可。

## P13-W09 目录权限与 Windows 沙箱

来自 doc-bridge af35c33d57f2d559584040d1ab7b68596a7ed8c4（20261206_克隆，AGPL-3.0，见本目录 LICENSE.txt）。按产品协议重写为 Node ESM，未引入原服务容器、宿主包或第二套运行时。

- apps/buddy/service/src/sandbox/SandboxDirectoryPermissions.ts、shared/permissions/permissionMode.ts → directory-permissions.js。保留四档、真实路径及设备和文件 ID，以案件、会话、回合和目录限定只读授权，原子替换，产品策略只收紧权限。
- apps/buddy/platform/process/{shellPrograms,supervisedShellProcess,windowsSandboxProcess}.ts、service/src/sandbox/backends/windows/{createPolicy,runWindowsSandbox}.ts → windows-sandbox.js 和 workspace/commands.js。限定 PowerShell、只读目录、私有临时目录、拒绝网络转发，校验原生进程和启动身份，按信号关闭并消费回收回执。宿主维护仅允许三项固定只读查询，同走原生隔离。
- apps/buddy/native/host/src/shell_sandbox/{process,setup}.rs、shell_sandbox.rs 与 Cargo.toml 为 A1100 协议参考。按原锁文件在 apps/buddy/native 执行 cargo build --locked --release -p lexora-buddy-host --bin lexora-buddy-sandbox --bin lexora-buddy-process-control。P13-W03 负责产品身份、两件 vendor/native、受信安装目录与服务联验；原 doc-bridge 安装实例不能替用，未就绪不得执行。

## P13-W14 草稿版本与作用域

doc-bridge af35c33d57f2d559584040d1ab7b68596a7ed8c4，AGPL-3.0。对照 apps/buddy/service/src/chat/ComposerDraftService.ts 的 scope 和提交事件，以及 apps/buddy/service/src/storage/commitComposerDraft.ts 的 expectedRevision 冲突处理。合成为 workspace/sessions.js 按 threadId 的 SQLite 条件提交，不引入原存储或消息库。许可全文沿用本目录 LICENSE.txt。

## P13-W01 · 会话与引用
同上 doc-bridge af35c33d57f2d559584040d1ab7b68596a7ed8c4，AGPL-3.0，保留 LICENSE.txt。对照 apps/buddy/service/src/conversations 下的 SessionReferenceAccess、ReferenceSnapshotAccess、searchConversationHistory、ConversationCleanupService、SessionReferenceService 及 ComposerDraftService 与 commitComposerDraft，适配 Runtime 的 thread、turn 和 item 及 workspace 的 SQLite 草稿。沿用分支画布现有布局及连接实现，原生指针事件实现平移。

## P13-W03 · 2026-12-13

doc-bridge af35c33d57f2d559584040d1ab7b68596a7ed8c4，AGPL-3.0-only，沿用本级 LICENSE.txt，并保留原 NOTICE。

- 沿用 W09 的 directory-permissions.js 和 windows-sandbox.js。对照 apps/buddy/service/src/sandbox/{shellCapability,wslShellCapability,sandboxFilesystemPolicy}.ts、backends/windows/createPolicy.ts 和 shared/permissions/permissionMode.ts，按当前工具接口收紧审批，增加临时写权和独立 Juscite 组件身份。
- apps/buddy/shared/files/wslPath.ts 与 service/src/wsl/{WslHostPool,wslProcess,wslHelperScript}.ts 取原模块。相对导入补 .ts，helper 环境只留必要 Windows 路径，不复制原 Pi 注册工厂。
- native/src 来自 apps/buddy/native/host/src 的 Windows shell_sandbox、process_control、supervised_shell、private_directories、installation_gate、windows_fs、windows_path、windows_security 与两个 bin。保留原 job、管道、WFP、取消、ACL 和句柄检查。删去未引入的 Linux、终端、图像和文件操作模块，服务、账户、管道、作业对象、安装路径、卸载键、互斥量、SID 盐及 WFP GUID 全部独立命名。PowerShell 不覆盖本机执行策略。Cargo.toml 收拢成单 crate，Cargo.lock 从原工作区裁剪，使用标准 cap-primitives 不带原 UNC 补丁，Windows 原生沙箱拒绝 UNC 路径。
- 仅显式设置 JUSCITE_BUILD_SANDBOX=1 的组包阶段调用 native/build.mjs。要求已有 Windows x64 Cargo、工具链和锁定依赖缓存。脚本用 --locked --offline 构建，在镜像后装配 workspace/vendor/native，逐字节比对。不会安装服务或进行提权。单独核验可用 node plugins/dsh-engine/workspace/upstream/doc-bridge/native/build.mjs <隔离输出目录>。

## P13-W05 自动备份调度与 WebDAV 同步（doc-bridge 原件随附）

- 来源仓库：`doc-bridge`（`af35c33d57f2d559584040d1ab7b68596a7ed8c4`）
- 原路径：
  - `apps/buddy/electron/main/sync/BackupScheduler.ts`
  - `apps/buddy/shared/sync/backupSchedule.ts`
  - `apps/buddy/electron/main/sync/SyncHub.ts`
  - `apps/buddy/platform/sync/WebDavAdapter.ts`
- 许可证：**AGPL-3.0**（强著佐权，全文见本目录 `LICENSE.txt`；不得改标为 MIT）
- 说明：四份 TS 原件原样随附，供 `workspace/backup-schedule.js` 与 `workspace/backup-sync.js` 对照复用（不直接编译 TS）。对外分发或联网提供服务前须核对 AGPL-3.0 相应源码提供与同许可义务，或另获作者授权。