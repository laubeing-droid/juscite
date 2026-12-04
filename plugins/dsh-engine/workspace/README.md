# Juscite workspace（G⑥ Host）

Juscite × DSH 的**案卷材料 + 研究记录**插件（对应旧产品 `mcp-workspace` 的
`list_case_files` / `read_case_material` / `search_workspace`，以及研究记录的两个工具）。

## 能力

- **我的资料（#138）**：设置页「我的资料」管理姓名、身份、律所、证号、电话、城市、邮箱和
  微信；核心字段未齐提示，身份联动证号标签。唯一数据源为
  `<JUSCITE_DATA_DIR>/modules/juscite.profile.json`，由本插件 profile GET/POST 读写。
  sidebar.identity 呈现最新资料；docs 渲染时读公共资料补模板与落款，显式文书字段优先，
  缺失仍待填。无名片制作入口。资料和 calc.db 纳入既有备份，不含账户凭据。
  检查：probe-138-profile.mjs、probe-138-profile-ui.mjs；成品验收另计。

- **案卷目录**：读案件 `workspace_path`（`cases.db` 由 `@juscite/dsh-cases` 拥有，这里
  **只读**打开），列文件、读文本、按关键词检索文件名与正文。
  所有路径都约束在该目录内：`..`、绝对路径、软链接越界一律 400；二进制（前 1 KB 含 NUL）
  拒绝按文本读取；读取 ≤1 MB、检索 ≤400 文件 / 50 命中 / 单文件 256 KB。
- **材料解析（G-①）**：`case_file_extract` 把常见材料抽成纯文本 ——
  `.pdf`（vendored `unpdf`，自带 serverless pdfjs，无需 worker）、`.docx`（自解 OOXML，
  **不引 mammoth、不产 HTML**）、`.xlsx`（sharedStrings + 单元格，行内 tab 分隔）、
  `.txt/.md/.csv/.json/.xml/.html`。编码先按严格 UTF-8，失败回退 **gb18030**（Node 内置）。
  边界：单文件 ≤ 20 MB；`.doc` 老二进制明确提示另存为 `.docx`；扫描件 PDF 无文本层时
  返回 `needs_ocr: true`（OCR 属 P2，不许编造正文）。
- **研究记录**：每个案件一份 JSON（`$DSH_HOME/data/juscite-research/<case>.json`），
  字段 `case_id / topic / notes / candidates[] / updated_at`；`save` 只覆盖传入字段。
- **数据备份作业**：登记的既有业务库与原件导出为 ZIP64，带逐件摘要和人读清单；
  合并保留本机同主键记录，整库恢复先留可验证回滚点。接口与维护窗口约束见下节。
- **不做**：旧产品的 3 个技能资源工具（`list/read/search_skill_resources`）由 DSH 原生
  Skills 覆盖（见 LEGACY-PARITY A28）。

## 模型工具

| 工具 | 作用 |
|---|---|
| `case_files_list(case_id, subpath?, limit?)` | 列案卷文件（跳过 `node_modules`/`.git`，最多 500 条，深度 5） |
| `case_file_read(case_id, path, max_bytes?)` | 读纯文本（默认 256 KB） |
| `case_file_extract(case_id, path, max_chars?)` | **解析** pdf/docx/xlsx/txt 等（默认返回 12 万字，最大 40 万） |
| `workspace_search(case_id, query, limit?)` | 文件名 + 正文检索，返回路径/行号/摘要 |
| `case_research_get(case_id)` | 读研究记录 |
| `case_research_save(case_id, topic?, notes?, candidates?)` | 保存/合并研究记录 |
| `case_workspace_init(case_id)` | 建 `documents/evidence/notes/outputs` 四件套（幂等） |
| `case_file_redact(case_id, path, output?)` | **docx 归一化 + 脱敏**：段落级拼 run → 套脱敏规则 → 写 `outputs/*.redacted.docx`（原文件不动） |
| `case_autofill(case_id, path, overwrite?)` | 从材料抽案号/法院/原告/标的额/案由并回填案件（默认只填空） |

## HTTP API（同源、Connection 鉴权）

```
GET  /api/juscite-workspace/files?caseId=&subpath=&limit=
GET  /api/juscite-workspace/file?caseId=&path=&maxBytes=
GET  /api/juscite-workspace/extract?caseId=&path=&maxChars=
GET  /api/juscite-workspace/search?caseId=&q=&limit=
GET  /api/juscite-workspace/research?caseId=
POST /api/juscite-workspace/research/save   { caseId, topic?, notes?, candidates? }
POST /api/juscite-workspace/workspace/init  { caseId } → { ok, root, created[], existing[] }
POST /api/juscite-workspace/redact-docx     { caseId, path, output? } → { ok, source, output, hits[], changed }
POST /api/juscite-workspace/autofill        { caseId, path, overwrite? } → { ok, extracted{}, updated[], skipped[] }
```

错误统一 `{ ok:false, error:'中文' }`：缺案件/无案卷目录/路径越界/二进制 400，
案件或案卷目录不存在 404。

## 环境

`JUSCITE_CASES_DB` 覆盖 cases.db 路径；`JUSCITE_RESEARCH_DIR` 覆盖研究记录目录。

## 验收

`node tools\probe-workspace.mjs`（10 项）：建临时案卷 + 案件 → 列目录（跳过 node_modules）→
读文本 → `../` 越界 400 → 二进制 400 → 正文检索带行号 → 研究记录往返 → 模型
`case_files_list` + `workspace_search`。

`node tools\probe-file-extract.mjs`（12 项）：UTF-8 / GBK / DOCX / XLSX / PDF 抽取 →
扫描件 `needs_ocr` → `.doc` 400 → 路径越界 400 → 模型 `case_file_extract` 读合同。

## 备份与恢复接口

实现正本为 [backup.js](backup.js) 与 [backup-worker.py](backup-worker.py)。通过现有
`/v1/dsh/plugin-api/api/juscite-workspace/backup/` 调用，继续使用宿主已有鉴权；不注册新 runtime 业务路由。

| 接口 | 输入与结果 |
|---|---|
| `POST export` | `{outputDirectory?,shellSettingsSnapshot?}`；202 `{ok,job,target}`，默认在用户文档目录建独立时间戳子目录 |
| `GET status?job=...` | 返回持久化作业记录；`running/completed/failed/cancelled/interrupted`，成功结果含归档路径与快照锁持有毫秒数 |
| `POST prepare` | `{archivePath,mode:"merge"|"replace",shellSettingsSnapshot?}`；异步校验后返回恢复计划路径与 `restartRequired:true`，此步不写业务库 |
| `POST cancel` | `{job}`；只停止对应作业的子进程，不按进程名操作 |
| `GET rollback` | `{ok,directory,keep:3,items}`；条目是本机实际保留的多库回滚归档 |

`backupStores(dataDir)` 是归属白名单：会话、案件、当事人、证据、待办、日程、文书、审计
既有库，已有 docs/cases engine 库，原件、文书文件、研究记录、本 runtime 本地记忆及管家状态。
完整作业再调用 `collectBackupAssets`：清单位置来自运行时已经解析的
`JUSCITE_PLUGINS_MANIFEST`，不会另猜清单；技能与知识库通过已有插件的窄读面提供当前存储位置：
`GET /api/juscite-skills-catalog/backup-scope` 返回已生效的安装/自定义/回收站目录，
`GET /api/juscite-knowledge/backup-scope` 返回正在使用的 dataDir/dbPath、托管进程 PID 与排除范围。
壳可显式传入已脱敏的 `shellSettingsSnapshot`。插件配置与壳设置作为公共配置快照入包，
递归排除凭据字段，并清除 URL 的用户名、口令和凭据查询参数。

归档不决定恢复位置，所有位置均由当前白名单与实际拥有者确定。KS 的
`knowledge_source_credential`、`llm_binding` 两表保留结构但不读取、导出其行；SSH 私钥目录排除。
其余元数据与 wiki 原件纳入，嵌套 `index.db` 同样钉只读快照。恢复时当前凭据行只在本机 SQLite
内转入候选数据库，不进入归档或应用层对象。普通缓存、临时预览和可重新取得的法规镜像不入包。
独立记忆产品的数据与 ACL 沿其独立生命周期；仅保存脱凭据的连接与身份引用，不扫描、恢复其库。
外置脱敏产品同样沿其既裁边界，不因备份扩大读写范围。

导出先保留各 SQLite 写者，再用只读事务复制同刻数据库并固定原件句柄；写锁在压缩前释放。
清单逐行写，正文按 64 KiB 流式读取，摘要取实际写入字节；`原件清单.csv` 使用人读名与 UTF-8 BOM。
托管原件按既有 UUID/内容地址保持版本。路径改名后仍读固定的原文件；在位改写会使导出拒绝发布。
Windows 对已打开目标的单步覆盖可能返回共享限制，外部编辑器应在备份结束后重试。
归档为本机普通 ZIP，包含敏感业务内容；默认不包含口令加密，目标目录的访问保护由用户与系统管理。

恢复须由壳完成既有访问保护校验，停止其 runtime 及托管存储子进程，核实停止成功后再调用
`runBackupWorker({operation:'apply',stores,plan,rollbackDirectory,runtimePid})`。
停机前用 `collectBackupAssets(...)` 或 `service.captureStores(shellSettingsSnapshot)` 取得当前权威，
不能只取静态 `service.stores`；预检计划还会记录 KS PID，执行器要求这些进程均已退出。
`runtimePid` 必须是刚停止的 runtime PID；引擎在 Windows 读取其退出码，在活动或无法核实时拒绝写入。
数据换入后 `configurationPending` 若为 true，壳须逐项用 `readRestoredConfiguration(item)` 再脱凭据，
将公共配置交各自已有 setter 恢复；保留当前凭据、当前数据根与已安装插件的归属，不能按归档旧路径换根，
不能凭归档来源直接激活未知插件。配置保存失败时恢复数据回滚点并还原停机前公共配置。
只有数据、配置和审计都成功后才可重启，不允许从普通 plugin-api 直接换活库。

整库恢复与合并均先生成并校验一个多库回滚归档，保留最近三点；路径检查依次要求绝对路径、
没有 `..`、展开链接、位于回滚目录内。每份 SQLite 在同目录写临时件后原子换名、清旧 WAL/SHM，
回读摘要。替换限定于当前白名单中的数据域，清除该范围内归档没有的本机原件；其它目录不参与。
合并只补新主键，不覆盖、不删表；跳过的原件不解压读取，报告为带 BOM 的 `合并报告.csv`。
FTS 经虚拟表写入更新索引，不直接拼接其 shadow 表；审计链发生分叉时拒绝合并，保留原链供整库恢复。
KS 同 wiki 主键的原件和辅助索引整体保留本机，不读取该 wiki 被跳过的归档原件。

`backup_restore_failed_rolled_back` 表示已恢复至执行前状态；`backup_rollback_failed` 表示不得启动，
须从保留点恢复；`rollback_integrity_failed` 在任何业务写前拒绝。手工恢复仍通过同一执行器的
`operation:'rollback'`、`path`、`rollbackDirectory` 和已停止 `runtimePid`，复用同一校验与换入路径。
恢复成功会向已有审计链追加记录，替换判据来自原业务集合与数量，不依赖接口路径名。

定向检查：`node probes/probe-164-backup-jobs.mjs` 验证真宿主作业与维护接线；
`node probes/probe-148-backup-assets.mjs` 真挂技能和 KS，核当前配置位置与脱凭据边界；
`py -3 probes/probe-164-backup.py --large` 验证合成数据下的恢复、并发、ZIP64 与超过 4 GiB 原件。
先在仓库根执行既有 `npm run build --prefix runtime`。测试始终使用自行建立的隔离根，不能指向生产数据。

停机协调器位于 `shell-source/src/main/backup.ts`，由主进程 IPC 装配，不能从 G2 直接换活库。
`createBackupCoordinator(options)` 提供 `restore(preparation)`、`rollback(path)` 和只读 `busy`；
preparation 是既有 prepare 作业的 `{ok:true,plan}`，计划必须位于当前 `backup-jobs` 中。
每个主进程只保留一个协调器，重叠维护返回 `backup_busy`。

`options.backend` 复用本包已有实现：同一备份 service 的 `captureStores`、`rollbacks`，以及
`runBackupWorker`、`readRestoredConfiguration`、`mergeRestoredConfiguration`、`prepareBackupRollback`。
Python 选择沿 `runBackupWorker(request,{python})`，不要让主进程再造一套解压或 SQLite 恢复实现。
主进程显式注入当前数据根、`checkAccess(true)`、`processId()`、`stop()`、`start()`、
`requestOwner(path)`、`getSettings/applySettings`、`getPluginConfig/applyPluginConfig` 和 `audit`。
`requestOwner` 必须携带本次请求会话；`audit` 使用现有审计拥有者在停机期间写入，并在返回前关闭数据库。
当前源码只有 DSH 清单读取/装配面，没有通用写回 setter；主集成须提供其合法写入拥有者。
缺少配置或审计回调时，协调器在停机前拒绝，不直接覆写安装中的清单文件。

执行顺序为：核实预检计划 → await step-up → 捕获当前公共设置、插件配置和实际 owner scope →
记录自有 runtime PID、当前 KS PID 与计划记录的 PID → 只调用监督器停止自有 runtime →
逐一确认这些进程已经退出 → worker apply（生成并校验 keep3 回滚点）→ 再脱凭据读取配置 →
经各自 setter 应用公共配置 → 追加现有审计链 → 清 `configurationPending` → 重启。
`mergeRestoredConfiguration` 保留当前凭据、数据/工作区根、安装/执行位置和连接绑定；
插件 source 与模型 provider id 只匹配当前已知身份，陌生项进入 `skippedConfiguration`，不自动激活。
带凭据的其他对象数组也按唯一 id 匹配；缺少稳定身份时保留当前数组并报告跳过，不能按位置串接凭据。
merge 只补当前没有的公共字段，replace 更新公共偏好；两者均不删除当前已安装来源或替换访问保护。

G2 export/prepare 从各自 Request 捕获 Cookie，作为仅存在于闭包中的 `requestOwner` 传入延迟作业。
Cookie 不进入作业 JSON、worker 输入、归档或日志；不能用 runtime bearer 代替开启保护后的会话。
拥有者请求只允许无 userinfo 的本机 HTTP，拒绝重定向；失败返回 `backup_owner_unavailable`。
主进程也可直接 `service.captureStores(shellSettingsSnapshot, requestOwner)`，停机前获取真实存储位置。
prepare 未携带壳快照时只登记该配置类型用于预检，绝不把这个空占位当作停机前公共配置或回滚快照。
插件卸载会取消自有备份子进程，并等待退出及最终作业状态写完后完成异步 dispose。

配置 setter 在写后抛错或审计失败时，协调器调用同一 worker 验证并恢复数据回滚点，再还原两个配置拥有者，
补失败审计后才重启；返回 `backup_restore_failed_rolled_back`，details 含 `restarted:true`。
数据或配置回滚失败返回 `backup_rollback_failed`，保留回滚点且 `restartAllowed:false`；
进程退出无法证实返回 `backup_process_still_running`，不写入也不启动另一个 runtime。
恢复完成后的启动失败返回 `backup_restart_failed`、`committed:true`，保留已校验的新数据及回滚点；
不能在可能已经新启的进程下换库。主监督器负责该启动故障，不得把它显示为恢复前状态。
手工回滚同样先认证、捕获当前位置，流式核验选中点的摘要并固定副本，再走相同 apply/配置/审计路径；
它会新留一个当前状态回滚点，旧点被 keep3 修剪时仍能完成读取。失败回滚时保留必要副本供人工恢复。
runtime 已因失败保持停止时，调用方仍须提供已验证的维护权限与自有 PID/owner scope，不能用无凭据路径绕过。

`node probes/probe-164-maintenance.mjs` fresh 编译主进程叶实现，使用合成登录会话、真实 HTTP owner、
真实 runtime/SQLite 写入子进程、ZIP/SQLite 和现有审计实现验证停机、配置故障与回滚。
真正 IPC、壳停止协议和打包维护入口须由主集成另验；本探针不替代成品验收。

原生装配 `shell-source/src/main/backup-bridge.ts` 复用本包公开的 `./backup` 与 `./access`。
`backup:action` 将导出、预检、查询和取消交回同一 P 作业；只有已完成的预检作业可进入停机恢复。
主进程从设置拥有者提供脱凭据快照，不让界面取得私有设置。恢复会暂停重连和看门狗，等待自有进程退出，
依次应用业务数据、公共配置、审计，再启动运行时。完成后须重新登录。

停机前在现有 `backup-jobs/native-recovery.json` 保留本次执行状态、固定存储位置和公共配置，
不保存口令、会话或 API key。恢复失败或中途退出后，该记录会阻止下次自动打开业务数据。
维护页面仍从当前安装的 P 客户端加载；停机期间仅由同一 `createAccessService` 处理账户验证，
复用原账户文件和原 keychain 名字空间，不复制账户或修改身份要求。验证后可恢复执行前的已校验回滚点，
或在数据、配置与审计已经提交时重试启动。进程未退出、记录损坏、回滚点有歧义或校验失败均保持停止。
`maintenance:state` 只暴露阶段、是否忙和错误码；不暴露文件路径、账户或业务内容。

`node probes/probe-164-native-bridge.mjs` 验证真实注册 IPC、私有 Node 运行时、P 作业、Python 换入、
公共配置、审计和重建控制器后的离线账户恢复。Electron IPC 与系统加密传输在此探针中使用合成替身；
成品维护入口、真实 Windows keychain 和安装升级验收仍须另验。

`node probes/probe-164-electron-bridge.mjs` 另外以隔离小型源应用验证当前 Electron、原生产预加载构建脚本、
真实 IPC、Windows safeStorage 的合成密钥加密、私有 Node 与本机 P/Python 恢复。
该检查不运行产品 main，不证明成品正常入口、TOTP 全链或干净安装／升级已经通过。

## 本机访问保护（#136）

`access.js` 由现有 workspace 插件持有账户和会话。宿主只调用一次
`mountAccessRoutes(ctx, {dataDir, keychain})`，其中 `dataDir` 必须显式指定为当前 runtime 数据根，
`keychain` 使用已接入的壳密文桥。也可先 `createAccessService({dataDir,keychain,now})`，
再将该实例交给 `mountAccessRoutes(ctx, service)`。`now` 默认 `Date.now`，定向测试可注入时钟。
不得另建第二实例做网关鉴权：两个实例没有共享会话。

16 条 exact G2 路由统一位于 `/api/juscite-workspace/access/`，不注册模型工具。
`status`、`authorize` 使用 GET/HEAD，其余使用 POST JSON。成功返回 `{ok:true,...}`，
失败返回 `{ok:false,error}` 和相应 HTTP 状态。错误不包含口令、答案或秘密。

| 路由后缀 | 请求字段及前置 | 结果 |
|---|---|---|
| status | 无；可匿名 | enabled/authenticated/stepUp；登录后另含用户名、问题文本、TOTP 状态、策略、剩余恢复码数量及过期时间 |
| authorize | 现有 Cookie；`x-juscite-step-up:1` 只收紧 | 当前会话授权；未开启保持旧行为，已开启未登录 401，缺提权 403，坏账户 503 |
| setup | username、password、confirmPassword；仅首次 | 创建即登录；一次性返回 8 个恢复码，须由用户自行保存 |
| login | username、password；启用 TOTP 时另需 totpCode | 12 小时会话 Cookie；用户名大小写不敏感 |
| logout | 已登录 | 吊销当前会话，清除 Cookie |
| step-up | 已登录；currentPassword、启用时 totpCode | 重新验证，授予 15 分钟敏感操作权限 |
| password | 已登录；currentPassword、password、confirmPassword | 更新口令，吊销其他会话；启用 TOTP 且没有有效提权时另需 totpCode |
| username | 已登录；username、currentPassword | 更新登录名称 |
| questions | 已登录；currentPassword、questions 数组，每项 question/answer，共 3 项 | 保存问题和答案哈希，答案不回显；启用 TOTP 且没有有效提权时另需 totpCode |
| recovery-policy | 已登录且已提权；policy | 保存在线找回策略并吊销其他会话 |
| totp-start | 已登录且已提权 | 返回 secret 和标准 otpauthUrl，10 分钟内确认；只供本人设置界面展示 |
| totp-confirm | 原绑定会话且仍有提权；totpCode | 确认 TOTP，吊销其他会话 |
| totp-disable | 已登录且已提权；策略不得依赖 TOTP | 关闭 TOTP，移除密文秘密，吊销其他会话 |
| recovery-challenge | username；在线找回已开启 | 5 分钟 challengeId、3 个问题及必须提供的因素，不回显答案 |
| recover | challengeId、answers 三项、password、confirmPassword，按策略另加 recoveryCode/totpCode | 重设口令，吊销所有旧会话；登录并授 15 分钟提权，可重新绑定丢失的因素 |
| disable | 已登录且已提权 | 只移除访问保护账户及相关密文秘密，不删除业务资料 |

默认找回策略为 `offline`，不开在线找回；忘记口令且无可用找回途径时，只能由本机用户
删除账户文件后重新初始化。其余完整级位为 `questions`、`questions-recovery-code`、
`questions-totp`、`questions-totp-recovery-code`：全部需要三题，后缀中的因素必须同时满足。
依赖 TOTP 的策略只在已经绑定时可选，关闭 TOTP 前须先调整该策略。
恢复码只保存高熵码的摘要，同一枚码的并发消费只允许成功一次。

账户文件固定为 `<dataDir>/access-protection/account.json`，仅保存 PBKDF2-SHA256
600,000 次迭代、独立随机盐的口令/答案哈希，以及恢复码摘要和策略状态。
答案校验先去首尾空格并转小写。账户目录或文件为链接、文件损坏或版本不支持时拒绝授权。
会话仅在内存，Cookie 为 HttpOnly、SameSite=Strict、Path=/，12 小时固定过期，重启失效；
HTTPS 时额外设置 Secure，本机 HTTP 不伪称具有 TLS。TOTP 秘密与未确认秘密只进入
`keychain` 的 `workspace.access.totp.*` 键；桥缺失或故障返回 503，不回退到明文。
TOTP 按 RFC 6238 的 SHA-1、6 位、30 秒实现，容忍相邻一个时间步，已接受的计数器不能重放。
因此刚用过的动态码不能立即再次验证，需等下一个时间步。

所有访问保护文件、哈希、会话和 TOTP 秘密均排除在业务备份外，备份恢复不得更换当前访问凭据。
网关从已挂载的 `authorize` exact handler 直接传入原业务 Request（不回环 HTTP、不消费正文），
敏感业务由网关强制追加 `x-juscite-step-up:1`；正常操作不得绕过该门禁。
插件缺席且账户文件存在时，宿主必须拒绝业务访问，不能当作未开启。
账户页匿名可读取状态、初始化、登录和按策略找回；其他保存动作由拥有者验证会话。
POST 拒绝异源请求，凭据连续失败 5 次后暂停 30 秒。401 表示需登录或凭据失败，
403 表示需提权/异源/离线找回，409 表示状态或因素前置不满足，429 表示需等待，
503 表示账户、存储或密文桥不可用；`access_rollback_failed` 必须保留现场处理。

定向检查：`node probes/probe-136-access.mjs` 使用完全隔离的合成数据根、内存密文桥替身和
RFC 6238 官方测试向量，另挂真实 DshPluginHost 检验同实例鉴权。壳 Cookie 存取、OS 密文桥、
设置界面、全体业务 API 门禁及成品集成验收须在宿主接线后另跑，不以本探针代替。
机制参考：[RFC 6238](https://www.rfc-editor.org/rfc/rfc6238.txt)、
[OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)、
[OWASP Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)。

## #175 脱敏过渡件收编（2026-12-04，P 叶实现）

接线使用现 `mountPrivacyRoutes(ctx,{documentReview})` 返回的同一服务：

```js
const privacyService = mountPrivacyRoutes(ctx, {documentReview: config.documentReview})
const {sources} = mountPrivacyControlRoutes(ctx, {dataDir, documentReview: config.documentReview, privacyService})
const complianceService = mountComplianceRoutes(ctx, {dataDir, compliance: config.compliance, sources})
registerComplianceTool(ctx, complianceService, {dataDir, defineTool}) // index 已有 defineTool
```

`documentReview={anonymizerRoot,vaultDir,rulesFile,nodeExecutable}` 均由现清单拥有者注入明确绝对路径。
`rulesFile` 是公开 CLI `rules list/apply --rules` 拥有的唯一全局事实文件。每次复核读取其版本，
合入当前 context/source 规则，冻结成该次自有 worker 的 `effective-rules.json`，再传 `review --rules`；
这是可重建快照，不是第二全局规则账。原格式与新来源 CLI 不再猜默认规则文件。`compliance={webRoot,pythonExecutable}` 指向已安装的
既有合规资源与私有 Python；不找 cwd、不建 venv、不联网 pip。此节接线示例由集成者在原 index 串行接入。

`/api/juscite-workspace/privacy/` 现精确路径 45 条：原 11 条，加 `POST review-submit`；
来源 `GET/HEAD sources,source,history,history-item`、`POST source-register,source-document,source-review,job-review,job-collect,job-cancel`；
控制 `GET/HEAD control-state,rules,contexts,pending,audit`、`POST engine-readiness,rules-apply,rules-export,rules-import,legacy-rules-export,preflight,pending-save,pending-review,pending-resume,pending-delete`。
作用域与备份新增 `GET/HEAD scope-rules,backup-scope`、`POST context-save,scope-rule-save,scope-rule-delete,scope-rule-migrate,scope-rules-export,scope-rules-import`。
原 R 的 42 条是独立退役分母；不以新 P 路由数量代替逐项消费迁移验收。

- source-register 收 `{fileName,contentBase64,caseId?}`，20 MiB；文书来源须经 source-document `{documentId,caseId?}`
  从真实 docs owner 读取，禁止声明 documentId 冒充文书来源。存储仍为旧 redaction DB 与 sources 目录，
  仅增加 `engine_ref_kind/snapshot_leaf/rule_context_id/rules_revision_json` 引用与版本列；同案件/文书同内容重试同来源，异案不共享来源。
  source-review `{id,ruleContextId?,restart?:true}` 保存真实独立任务引用及生效版本，不复制签署状态；取消等待自有进程退出，
  重启后记录明确 interrupted，须重新复核。旧 source 可核验保留快照后显式重新处理成新来源，旧行保持原样。
- 旧 privacy DB 的 contexts/rules/pending 与 LVRD1/LVRULE1/AAD 保留。
  精确 `redaction.dataKey.v1` 由宿主 namespacing 和原生精确旧键兼容处理；旧密文无钥匙不生成替代钥匙。
  旧规则原行只读且 `engineApplied:false`，不会静默变成全局规则；可显式确认迁入原作用域。
  上下文沿原表按 revision 改名/归档，case 类型核真实案件引用，身份绑定不悄悄更换；旧 pending 不解封返回原文。
  新 pending-save `{scope:'chat'|'document',prompt,sourceIds?,ruleContextId?,caseId?,sessionId?,modelId?}` 加密写原表，
  更新须 `{id,expectedRevision,...}`；pending-review `{id}` 进入当前人工复核；pending-resume `{id}`
  只在提示稿及全部附件真实签署后给本机领取 URL，绝不自动发模型或返回原始 prompt；提示稿也冻结全局/所选上下文规则。
  pending-delete `{id,expectedRevision}` 等待本轮实际复核取消；旧记录只保留历史/重新复核路径。
- rules-apply 直接收公开规则 CLI 的 revision/change 合同；无 revision 拒绝，冲突整笔无副作用。
  rules-export `{password}` / rules-import `{password,contentBase64,revision,confirmReplace:true}` 是
  加密公开全局规则包；旧版 .lvrules 可导出，旧记录迁入须显式确认，不静默抹掉 context/source scope。
  独立 DSH 文本两工具尚无 rules 参数，明确 `dshTextRules:false`；CLI 文本来源走 review-submit，使用同一全局拥有者及本次作用域快照。
- scope-rules `?scope=context&contextId=` 或 `?scope=source&sourceId=` 读 `{revision,rules}`。
  scope-rule-save `{scope,contextId?|sourceId?,expectedRevision,id?,type:'regex'|'blacklist'|'whitelist',pattern?,label?,track?,value?,enabled?}`
  使用独立公开 `applyRulesChange/compileCustomRules` 原语隔离验证；原表 LVRD1 加密，失败不落无效行。
  scope-rule-delete 收同一作用域、id、expectedRevision；并发同 revision 只准一笔，已迁入旧规则的删除保留确认引用，防旧规则复活。
  source-review 默认使用已指定上下文，或真实案件唯一活动上下文；多域不猜，异案/归档域具名拒绝。
  生效 lineage 明列 global/context/source 版本；在审任务不偷换规则，新复核才采用新版本。
  旧来源重新处理时保留不可由 renderer 冒认的 legacySourceId，继续冻结其原来源规则；未迁入的适用旧规则仍拒绝复核。
- scope-rule-migrate `{id,targetType,track?,expectedRevision,confirmMigration:true}` 只显式迁入旧规则原作用域，
  保留原行与迁入引用，重试幂等。尚未确认的适用旧规则返回 `privacy_legacy_rule_migration_required`；
  不支持类型具名拒绝；全局 disabled 列表迁入需 `enable:true` 明确启用。
  若公共全局文件已更新但原 DB 记录失败，返回 `privacy_migration_record_pending`，应按同一选择重试，不假称全事务完成。
- scope-rules-export `{scope,contextId?|sourceId?,password}`；scope-rules-import
  `{scope,contextId?|sourceId?,expectedRevision,password,contentBase64,mode:'merge'|'replace',confirmTarget:true}`。
  包内 ID/来源不自动决定落点；merge 只补，replace 明确替换，跨名单冲突由公开 owner 整笔拒绝。
- backup-scope 仅列 P 拥有的两个原 SQLite DB、受控 sources、data-compliance/tasks 与清单明确的全局规则文件。
  `derivedRules.include:false,rebuildable:true`；不备份 OS key 或整棵独立引擎 private vault。
  excluded 中 independent-engine-vault.path 只投影显式绝对 vaultDir，供备份拥有者排除嵌在其他归档根中的整棵独立库；不扫描其内容。
  无公开映射/签署备份契约时，恢复引用保持 unavailable/interrupted 并要求当前复核，不能伪造可还原。
- `engine.configured` 仅代表软件接入。`deliveryReady:false` 直到真实当前签署交付；
  `documents.readiness` / engine-readiness 使用公开 doctor 的 NER/ORT 状态，不读取私有模型或映射实现。
  无可分发 NER 模型时明确 model_unavailable：可打开人工复核，但当前公开 owner 拒绝签署交付。
  `--no-ner` 不能绕过，适配器不使用该参数。原 repo 母树模型上的 CLI 证据不作为离线 stage 就绪证明。

`/api/juscite-workspace/compliance/` 9 个精确路径：GET/HEAD environment；GET/HEAD/POST tasks；
GET/HEAD task,task-state,file,input,progress；POST task-delete,collect。query id/key 与 POST id 按名取值。
tasks POST 收 `{mode:'review'|'desensitize',inputText?|file?:{name,dataBase64}|files?:[],documentName?,reviewType?,outputFormat?,caseId?}`。
外部 HTTP 不接受任意 filePath/outputDir。模型 `data_compliance` 的 file_path 经当前会话持久 workspace
真实路径和 symlink 边界读取后转字节；该 workspace 须经当前 cookie 读取真实持久 thread.workspace，
不信任 MCP body/exec 声明扩大许可，无持久目录具名拒绝，不以整个数据根兜底。
模型只得到安全状态、计数与本机复核 URL，不得得到原文、映射或报告正文；不回传可能含身份的标题与原文件名。
审查复用既有 worker；脱敏进入同一 signed source review，不再用旧 worker 的未签“完成”作交付。
原任务目录继续使用，旧产物只读历史且禁当新签署领取；报告下载仅本机人工入口。
worker 子进程白名单环境，当前请求 cookie 仅闭包/子进程内存传递，不入任务或 payload JSON。
stdout/stderr 丢弃，异常日志与状态仅固定码；Python `-I -B -X utf8`，不污染资源树缓存或按系统码页误读中文。
Windows 取消仅终止记录中的自有 PID 进程树并等真实退出；停止/删除均先等退出。
真实 vendor 兜底明确 `executionMode:'local-fallback',partial:true`；`modelApplied:'UNKNOWN'`，不冒充完整审查质量。

验证入口：`probe-175-privacy-rules`（真实公开 CLI 16 项）、`probe-175-privacy-vault`（真实 Dsh/原生旧钥匙密文兼容 12 项）、
`probe-175-privacy-control`（来源/并发/取消/中断/待发密文/backup scope 40 项）、`probe-175-compliance`（真实 Python/G2/tool 与实际 vendor 27 项）、
`probe-175-model-boundary <root> --staged`（无母树模型拒交付 7 项）；原格式回归 `probe-privacy-document-review`（59 项协议夹具，不是手工签署证明）。
其中预置签署交付协议夹具与真实未签任务分开；不调用 decision/apply/sign 伪造人审。
真手工签字、专业质量、生产数据/OS 安装迁移及统一候选门禁仍 NOT_RUN；R 42 行退役与全部 S/IPC 消费者由主集成后另验。

正常客户页 key `workspace-privacy` 增加“引擎与资料管理”，仅在 React 内存持有待发正文、规则包密码与配置表单；
原格式来源引用可跨页保留，未完成状态轮询当前 owner，重启后明确重新复核。
`workspace-compliance` 属 materials 八域，props `navigationTarget.sourceId` 仅定位真实合规任务 ID，`caseId` 仅关联新脱敏来源。
创建/查询都经正常 P G2，审查报告本机下载沿原 `downloadDataComplianceFile` 的
`{ok,dataBase64,contentType,filename}` 四字段原生二进制回执，失败不冒充已保存。
原生配置沿 `getAnonymizerConfiguration()/setAnonymizerConfiguration()` 同一 PluginManifestOwner，
保存需提权和明确重启确认，且 `reconnectRuntime({forceRestart:true}).ready===true` 后才提示服务就绪。
正常浏览器 `probe-175-privacy-ui <legalStage>` 44 项：P/client/G2/SQLite、实际无模型 CLI 与 Python 进程均真实，
原生配置及二进制 IPC 在该浏览器探针中为合成服务桥；与主集成实际 native IPC 证据区分。
vault 探针使用已冻结旧格式规范的标准 crypto/SQLite oracle（出处 b092a42ac96add0eecd35e87615f570bf60c08fb），
不再 import 已退役 R 的源码或 dist，12 项旧格式兼容断言保留。
三作用域 `probe-175-privacy-scopes <legalStage>` 当前31项，真实公开CLI/原DB加密与复核面板，未执行人审签字。
原生配置回执 nativeAudit.recorded=false 显示“设置已保存，操作日志未落账”partial，不冒充全成功。
正常规则页含上下文创建/改名/归档/恢复、专用规则编辑启停删除、加密包明确落点导入和旧规则显式迁入。
粘贴正文及 UTF-8 文本文件与原格式均走 source-register → source-review 的同一当前 CLI，不再从正常新建入口调用无专用规则的旧 DSH 文本工具。
每份材料可绑定真实案件和本次上下文；在审时禁换材料，取消等自有进程退出。领取后仅预览不超过20万字的已签 TXT，可明确复制/本机下载；回复还原仍只打开本机稿，不回填模型。
公开 owner 退出成功时固定本次交付文件，后续原输出路径变化不改变领取版本。旧 DSH 文本任务保留明确的历史查询/领取/本机还原入口，其没有公开取消接口的限制直接显示。
旧待发材料迁入收 pending-save `{legacyId,scope,sourceIds:[],confirmMigration:true,confirmAttachmentReplacement:true,caseId?,ruleContextId?}`；旧原文在密文拥有者内部重新加密，不回传表单，原行保留。
原附件不猜测继承，用户明确确认当前替代集合（可为空）；migration_source_id 保证同旧 ID 重试不覆盖后续人工选择，DTO 仅 migratedFrom/migratedTo。
新迁入记录仍须提示稿与附件分别复核签署，不能以迁入或 pendingTasks 数量冒充已交付。

## Third-party notices（批5-01 登记，2026-11-21）

本包源码 vendor 了 unpdf（github.com/unjs/unpdf，vendor/unpdf/：index.mjs 14,947 B + pdfjs.mjs 1,676,063 B），
按其 MIT License 原文保留于 vendor/unpdf/LICENSE（随包 files 分发；Copyright (c) 2023-PRESENT Johann Schopplich）。

- 版本 = UNKNOWN（具名）：vendor 目录无 package.json 与版本标记；与 npm 各版
  （0.10.0/0.11.0/0.12.1/1.0.0/1.6.0）dist 产物逐字节比对均不匹配（疑似 vendor 时 re-bundle）。PDF 解析行为面以
  extract 探针（probe-file-extract 12 项）为验收，不以版本号为准。
- 根 NOTICES 生成器盲区注记：仓库根 THIRD_PARTY_NOTICES.md 由 scripts/gen-third-party-notices.ts 从
  pnpm-workspace 成员 manifests 生成且 spec 逐字节锁定；本包无 npm dependencies 声明（vendor 是源码直引，
  extract.mjs:149 相对路径 import），故 unpdf 不在根 NOTICES 生成器输出内。本节即本包分发面的许可披露；
  若后续把 unpdf 改为 npm 依赖声明并入根 NOTICES 闭环，属独立工作项（需装依赖树重出+spec 重锁），
  未经票面批准不动。
  状态更新（批8-05，主仓 issue #44）：业主已挂小票，生成器以 `PACKAGE_VENDORED_SOURCES` 手工披露节把
  unpdf 并入根 THIRD_PARTY_NOTICES.md（「Package-vendored third-party source」节，版本仍记 UNKNOWN），
  --check/spec 字节全等保持闭合；npm 依赖声明化仍未做，如需仍属独立工作项。

## 智能录入（#142）

正常工作台首页的「智能录入」进入同一 workspace 插件页。支持智能、模型和纯离线三种识别；识别结果一律先供人工逐项复核，只有显式登记才进入既有 cases 录入账，确认后按原案件/节点/Butler owner 转案。未知金额与日期保持空值，不推算法定期间；在办冲突、任务派生部分失败与幂等重试沿原 owner 合同。

图片由用户选择或粘贴后本机预览，须确认发送，且当前运行模型确实已显式开启图像能力；纯离线模式拒绝图片，不伪称有公开 OCR API。图像模型必须返回可供人工对照原图的转写文本。可选姓名辅助仅替换已登记的至少3字姓名，不处理电话、证号、地址、金额、证据或图像；出站仍经现有隐私闸。截图读取质量和法律事实正确性不由合成协议探针证明。

4条新增 exact P 路由：`/api/juscite-workspace/intake/state`（GET/HEAD）、`/recognize`（POST）、`/jobs?id=`（GET/HEAD）、`/cancel`（POST）。任务只持内存状态及私有会话闭包；重启后旧任务明确404并提示重新识别。没有新增R业务路由或第二存储账。实际持久人审记录由 cases 的 `/intake/*` 管理。

专项 `probe-142-recognition.mjs` 使用实际 Pi SDK/HTTP/附件与 P owner，供应商和原生 UI 传输为明确合成夹具；包含真实图请求体、同源人审建案、任务重试和浏览器流程。另由 `probe-136-native-http.mjs` 验证已声明文件可在正常 workspace 真挂载并经原生私有Node桥到达。安装候选、真实模型/OCR识别质量、OS手工剪贴板验证仍 NOT_RUN。
