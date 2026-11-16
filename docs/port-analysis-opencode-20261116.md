# opencode 版 → 主仓 全量移植缺口清单与方案（2026-11-16）

> 分析对象：参照仓 `juscite-opencode版`（只读，未复制/未修改/未在其中运行任何东西）。
> 主仓基准：`juscite` 工作树现态（HEAD `ac6b4eb`，2026-11-16；`runtime/package.json` = `@opencode-ai/sdk 1.19.5`）。
> 口径：**行为等价**（照抄逻辑改写，禁整文件复制）；**全量**，不做场景裁剪。
> 本报告为唯一写入文件；未执行被分析仓任何脚本；报告中不含任何 KEY/凭据原文，涉及托管域一律以「占位/托管域」表述。

---

## 1. 结论摘要

1. opencode 版（`juscite-opencode版`）实为 **Electron 单体客户端**（channel v0.4.2 → Juscite v0.1.0 换皮现场，非源码仓）：主进程 `dist-electron/` 25 个 JS + 渲染端 `dist/` + `resources-extras/`（10 个 `.opencode/agent/*.md` + `opencode.exe` + `redaction-ocr.exe`），共 **45 个功能项 / 9 个功能域**（基线版本 = **channel v0.4.2，2026-10-24，该线最后一个版本**；其中 F44/F45 系 2026-11-16 依业主提供的 v0.1.1–v0.4.2 更新历史回代码补遗）。
2. 四态判定：**已等价 10 / 部分 14 / 未实现 20 / 不适用 1**。
3. 内核委托层（sidecar、`opencode.json` 生成、全局 SSE 泵、工具 deny-by-default）主仓**基本等价且局部更强**（generation 守卫、凭据脱敏、静态 deny 与审批门分离）——这是主仓已吃下的最大一块。
4. 但委托层仍缺 `四件`：agent 提示词装载（`.opencode/agent/*.md`）、结构化输出（`format: json_schema`）、应用级任务恢复（直读 sidecar `opencode.db` 重建现场）、lease 化 sidecar 重启（凭证轮换不打断长任务）。
5. 真正的大缺口是 opencode 版独有的**律师工作台业务域**：本地法规库、案件/客户/证据/日程/文书库、材料导入抽取、隐私出站网关、脱敏审阅工作台、许可/设备身份/积分账户、凭据保险箱——19 个 ❌ 里 14 个在此。
6. 架构落差是移植的主要成本来源：opencode 版是「单体 Electron 主进程直办业务」，主仓是「壳(Kun) + shim runtime（HTTP/SSE 契约）」——所有业务域能力必须**翻译成 runtime HTTP 面 + MCP 工具面**，再靠壳新增 UI 消费。
7. 与主仓现行红线的三处硬冲突：`M1 UI 不变`（业务域 UI 无处安放）、`M2 数据全新`（业务域表结构是新增而非迁移，尚可接受）、`壳 bundle 永不改`（壳只能加 IPC/页面，不能改既有契约）。
8. 契约冲突集中在四处：事件 32 kind 枚举（`tool_catalog_changed` 等已满，新工具族要复用既有 kind）、审批门只治理 `juscite-gui` MCP 工具（新工具族须登记 `LEGAL_TOOL_NAMES`/`registerExternalToolNames` 具名白名单）、工具目录指纹、`opencode_session` 映射。
9. SDK 版本差是隐性风险：opencode 版 pin `1.18.31`，主仓 `1.19.5`——被移植代码里的 `promptAsync`/SSE 事件名/`tool.ids()`/`opencode.db` schema 都要按 1.19.5 复核（`docs/archaeology/03-opencode-sdk-integration.md:95-107` 已列 12 项核对表）。
10. 建议 6 个施工批：P0 委托层补齐 → P1 数据/身份地基 → P2 业务域 ∥ P3 工具与检索 → P4 脱敏与文档 → P5 壳 UI 与终验；总量级 **XL**（新增 ~25 个 runtime 模块 + ~30 个壳页面/组件 + ~20 条探针）。

---

## 2. opencode 版 功能清单总表（45 项 / 9 域）

> 关键文件路径相对 `juscite-opencode版/internal-archive-orig-brand/pristine-tree-snapshot/`（原品牌原版树，与 `build/app-dir/` 交付树逐文件同构，见 `docs/archaeology/04:98-103`）。`dist-electron/*.js` 均为 esbuild bundle，行号为该文件内行号。

### A. opencode 委托内核（9 项）

| # | 功能 | 职责 | 关键文件 path:line |
|---|---|---|---|
| F01 | sidecar 生命周期 | `opencode serve` 常驻：首选端口 27841→占用则探活复用→否则另分配；就绪探测 `/global/health` 回退 `/config/providers`；lease 化重启（凭证轮换等活跃请求结束）；退出即降级 `unavailable` + 尾部 4096B 脱敏 | `dist-electron/agent.js:41`（AgentRuntime）`:78/:88`（随机口令）`:90-97`（端口复用）`:104-113`（spawn）`:198-230`（probe）；`dist-electron/main.js:188226`（27841）`:188430`（acquireLease）`:188454`（restartWhenIdle）`:194256`（resolveAgentBin）`:194302`（resolveAgentCwd）`:194320`（端口注入） |
| F02 | `opencode.json` 生成 | `permission.external_directory=allow *`；`tools` 静态 deny（bash/edit/write/apply_patch）；provider 一律 `@ai-sdk/openai-compatible` + `headerTimeout:false`/`chunkTimeout:false` + `models.*.limit`；`mcp` 段注入第一方/第三方/自定义 | `dist-electron/main.js:186515`（writeOpencodeConfig）`:186500-186540`（provider 段）`:186413`（buildMcpConfigSection）；`docs/archaeology/03:33-37` |
| F03 | sidecar env 与 XDG 收敛 | 四个 XDG 目录全收进 `userData/opencode-runtime/*`；`OPENCODE_CONFIG` 指生成配置；`OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX=131072`；provider API Key / 托管短期凭证 / 各 MCP secret 以 `JUSCITE_*` 注入 | `dist-electron/main.js:186488`（buildAgentEnv）`:186495`（131072）`:186468`（collectMcpEnvVars） |
| F04 | agent 提示词装载 | 10 个 `.opencode/agent/*.md`：主助手 primary 禁全部内置工具、5 个法律子代理 tools 全 false、深研四件套 subagent + `temperature 0 / top_p 0.1 / reasoningEffort`；启动时拷到 `userData/.opencode/agent`，serve cwd=userData 自动加载 | `resources-extras/app/.opencode/agent/*.md`（10 个）；`dist-electron/agents.js:30`（MAIN_AGENT/AGENT_LABELS/routeAgent）；`docs/archaeology/03:111-117` |
| F05 | 会话创建与映射 | `session.create` + 前端会话↔kernel session 内存映射（LRU 50）带案件绑定/换案即弃/preserveOnResearchSessions | `dist-electron/agentClient.js:2267`（resetConnection）`:2422-2428`（create/get）；`docs/archaeology/03:47` |
| F06 | 全局 SSE 泵与产出泵 | 单条常驻 `GET /event` + 断线 1s 重建 + generation 防旧口令连接；150ms 节拍 `drain()` 产正文前缀；非活跃 240s 判 stall；工具输出外置目录回读 ≤5MB | `dist-electron/agentClient.js:2362`（ensurePump）`:2371`（event.subscribe）`:2384`（stopPump）`:2661-2738`（promptAsync+drain） |
| F07 | 结构化输出 | `format:{type:"json_schema", schema}`；取 `StructuredOutput` tool part 的 `state.input`（`metadata.valid !== false`）；SSE 丢事件时轮询 `session.message` 从持久化 part 恢复 | `dist-electron/agentClient.js:2667`（format 注入）`:2486-2523`（轮询恢复）；`docs/archaeology/03:52-58` |
| F09 | 中断/重试/错误话术 | abort + `ChatAbortedError`；网络类或空回复最多 3 次（abort→新建 session→重发），业务错误不重试；402/401/403/429 与网络错误转中文话术（`quota` 与非 `quota` 两类） | `dist-electron/agentClient.js:1506`（abort）`:2707-2711`（abort 调用）`:2769-2797`（重试策略）；`dist-electron/main.js:158144`（aiFailure.ts：QUOTA_ERROR 正则 + presentAIFailure） |
| F10 | 应用级任务恢复 | `AiContinuationStore`：任务快照 JSON（作用域校验 caseId/documentId/sessionId）+ 「继续中断任务」prompt 模板；恢复时**只读打开 sidecar `opencode.db`**，按 `session`/`message`/`part` + `json_extract` 重建正文/推理/工具现场 | `dist-electron/main.js:158094-158137`（store）`:158138`（CONTINUE_TASK_PROMPT）`:158140`（aiContinuationRecovery.ts）`:158440-158470`（只读 DB 重建）；`docs/archaeology/03:76` |

### B. 法律数据与 MCP（8 项）

| # | 功能 | 职责 | 关键文件 path:line |
|---|---|---|---|
| F08 | 每请求工具白名单 | 先 `tool.ids()` 枚举全部工具默认 **全关**，再按显式授权 + 法律白名单（`pkulaw-`/`yuandian`/`qcc-legal-`）放行；白名单枚举失败即拒绝本轮 | `dist-electron/agentClient.js:2327`（restrictedTools）`:2324`（失败即阻断）；`docs/archaeology/03:64-68` |
| F11 | 本地法规库 | 本机 `legal.db`：签名清单校验（schemaVersion/dataVersion/documentCount/sha256）、断点续传（Range `.part`）、增量包（delta base 版本+哈希）、原子安装与库校验、FTS 检索 + 分面 + 效力状态 | `dist-electron/legalData.js:30`：`:239`（verifyLegalManifest）`:402`（legal.db 路径）`:739`（versions 表）`:807`（check）`:820-904`（install）`:933`（downloadPackageWithResume）`:1029-1035`（laws:status/facets/search/get/update:check/update:install/openSource） |
| F12 | 第一方 MCP（6 server / 24 工具） | 手写行分隔 JSON-RPC over stdio：`mcp-legal-data`(9) `mcp-case`(2) `mcp-workspace`(6) `mcp-doc`(4) `mcp-schedule`(2) `mcp-compliance`(1)；DB 只读打开；除 legal-data 外**强制过隐私网关**；异常脱敏截 500 字 | `dist-electron/mcp/registry.js:30`（FIRST_PARTY_MCPS，见 `main.js:177388`）；`dist-electron/mcp/firstPartyServer.js:25`：`:1551`(search_laws)`:1874`(get_law)`:1955`(get_law_history)`:1968`(list_cases)`:1999`(list_case_files)`:2093`(list_documents)`:2151`(list_schedule)`:2195`(check_party_conflict)`:2248`(search_laws_batch)`:3171`(get_law_articles_batch)`:3576-3602`(research record 三件) |
| F13 | 第三方三家法律数据 MCP | 全 `type:"remote"`：企查查 10 子 server（`agent.qcc.com/mcp/{server}/stream`）、北大法宝 9 子 server（`apim-gateway.pkulaw.com/{server}`）、元典 1 server（`open.chineselaw.com/mcp`）；字段级 secret 以 `{env:JUSCITE_MCP_*}` 引用；每 server 有 defaultOn 开关 | `dist-electron/main.js:177560`（MCP_PLUGINS）`:177579-177589`（qcc 10）`:177609-177617`（pkulaw 9）`:177620-177700`（yuandian）；`dist-electron/mcp/plugins.js:30` |
| F14 | 中文检索与融合 | `Intl.Segmenter zh-CN` 分词 + 概念短语 + 停用词表；`search_laws_batch` 多路 RRF 融合 | `dist-electron/mcp/firstPartyServer.js:872-953`（分词/停用词）、`:2248`（RRF 批量） |
| F15 | 引文抽取与落账 | 对 chat 收集的 `{tool,output}` 启发式抽取引文：键名候选表 → 效力状态正则（现行有效/已修订/已废止/存疑）→ provider 按工具名前缀 → 去重，落 `citation` 表 | `dist-electron/main.js:177415-177495`（TITLE_KEYS…extractCitationsFromMcpOutputs）；`dist-electron/db.js:326`（citation 表） |
| F16 | 深度法规研究编排 | 多阶段编排（发现 3 并发 / 图谱 / 审计 / 补查 / 合并 / 分片核验 4 并发 / 台账 / 综合），各阶段独立 kernel 会话 + 研究台账记录 | `dist-electron/main.js:156502`（legalResearchGraph.ts）`:157967`（legalResearchRecord.ts）；`docs/archaeology/03:78` |
| F17 | 本地语义检索 | 冷加载本地 embedding / reranker（onnxruntime + @huggingface/transformers）做语义召回 | `dist-electron/mcp/firstPartyServer.js:216-598`（legalSemanticSearch.ts）；`dist-electron/main.js:186435`（冷加载注释） |

### C. 业务域（7 项）

| # | 功能 | 职责 | 关键文件 path:line |
|---|---|---|---|
| F18 | 案件工作台 | 19 个 `cases:*`（list/get/create/detail/delete/search/setSummary/setRisk/setStrategies/defaultFolder/createFromFolder/importFromFolder/scanImportFolder/analyzeImportFolder/autoFill/recognizeContract/evidence 关联）；案件目录 `cases/<id>/{documents,evidence,notes,outputs}` + `case.yaml` + **案件级 `AGENTS.md`**（含元信息与待办区，待办变更即回写） | `dist-electron/workspace.js:30-164`：`:43`（caseWorkspaceDir）`:57-69`（case.yaml）`:70-99`（AGENTS.md 模板）`:109`（syncCaseWorkspaceTodos）`:141`（子目录）`:142`（ensureCaseWorkspace）；`dist-electron/db.js:149`（case）`:169`（case_party）`:177`（case_stage_event）`:494`（case_note） |
| F19 | 客户/当事人/利冲 | `clients:*` CRUD + `parties:*` + `conflict:check/resolve`（利冲命中与裁决） | `dist-electron/db.js:136`（client）`:258`（conflict_check）`:271`（case_party 索引） |
| F20 | 文书库 | 16 个 `docs:*`：CRUD + 版本（`document_version`）+ 回收站/恢复/purge + 标题内容 FTS + `docs:ai:*` 侧栏对话持久 + 导出；`docxExport` 把富文本段落/表格转 docx | `dist-electron/db.js:185`（document）`:198`（document_version）`:492`（document_fts）`:302`（doc_ai_turn）；`dist-electron/main.js:176883`（docxExport.ts）`:158803`（documentContent.ts） |
| F21 | 证据与证据目录 | `evidence:tag`、`evidenceCatalog:list/save/export`；证据与证据文本双 FTS；AI 辅助填目录（引文回填） | `dist-electron/db.js:210`（evidence）`:225`（evidence_catalog）`:502-504`（evidence_fts/evidence_text_fts/evidence_text） |
| F22 | 日程/待办/提醒 | `schedule:create/update/delete/list/remind` + `tasks:add/update/toggle/remove/setDue/list/caseList`；`ReminderScheduler` 每 60s 扫描 `remind=1` 日程，命中窗口弹系统通知（去重 Set） | `dist-electron/reminders.js:35`（ReminderScheduler）`:42`（6e4 定时）`:48-76`（scan/Notification）`:29-31`（SQL）；`dist-electron/db.js:236`（task）`:245`（schedule_event） |
| F23 | 审计链 | `audit:append/list`：HMAC 链式审计日志（防篡改、可按序校验） | `dist-electron/db.js:339`（audit_log）；`docs/archaeology/03:175-183`（db/audit 行） |
| F24 | 案件材料导入与抽取 | `files:*` 8 通道 + `docparse/ingest|importCase|extractCase`：扫目录→解析→抽取案件要素→自动填充 | `dist-electron/main.js:177054`（docparse/ingest.ts）`:177110`（importCase.ts）`:177261`（extractCase.ts） |

### D. 文档解析与导出（3 项）

| # | 功能 | 职责 | 关键文件 path:line |
|---|---|---|---|
| F25 | 多格式解析 | 自研 docx（含样式/表格）/ 老 doc / PDF（26k 行，版式+表格）/ xlsx / mdtable 五路解析器 | `dist-electron/main.js:31039`(mdtable)`:31054`(docx)`:35726`(doc)`:45616`(plain)`:85319`(pdf)`:111586`(sheet)`:111624`(index) |
| F26 | docx 导出 | 富文本块模型 → `docx` 库生成 .docx（标题/段落/表格/列表/分割线） | `dist-electron/main.js:176883`（docxExport.ts） |
| F27 | 附件文件面 | `files:upload/list/text/searchText/extract/imageData/open/delete`（本地文件与图片数据面） | `dist-electron/main.js` files 通道族（IPC 清单见 `dist-electron/ipc.js`；通道面 198 条的 8 条） |

### E. 隐私与脱敏（3 项）

| # | 功能 | 职责 | 关键文件 path:line |
|---|---|---|---|
| F28 | 隐私出站网关 | `privacy:preflight`（出站前预检 + 占位符替换）、`privacy:pending:create/list/resume/discard`（挂起请求可恢复）、`privacy:restoreText`（回填还原）、`privacy:rule:*`（规则 CRUD/导入导出/开关）、`privacy:context:list`；策略版本 `case-redaction-v1` | `dist-electron/main.js:158163`（privacy/index.ts）`:158166-158173`（privacy.ts：策略版本 + REDACTION_RULES 六类） |
| F29 | 脱敏审阅工作台 | `redaction:source:*` / `job:*`（start/startSource/cancel/confirm/finalize/returnToReview/list）/ `review:get/page/thumbnail/decision/save` / `derivative:open/export` / `document:start`；实体识别 + docx 归一 + 策略编解码 + 加密 + 打印转 PDF + OCR sidecar（stdin JSON 协议 + sha256 校验）+ AI 交付 | `dist-electron/main.js:189848`(service)`:189887`(inspector)`:190093`(paths)`:190151`(crypto)`:190210`(strategyCodec)`:190240`(printToPdf)`:191388`(processor)`:191393`(entityDetector)`:191485`(docxNormalizer)`:191646`(ocrSidecar)`:192350`(aiDelivery)；`dist-electron/db.js:393/422/441/458/469`（redaction_* 五表） |
| F30 | 脱敏策略与实体库 | 规则/实体/上下文三表 + 稳定化名映射（同实体跨文档一致替换） | `dist-electron/db.js:352`（privacy_context）`:363`（privacy_rule）`:380`（privacy_entity）`:480`（pending_ai_request） |

### F. 身份 / 许可 / 凭据（5 项）

| # | 功能 | 职责 | 关键文件 path:line |
|---|---|---|---|
| F31 | 许可验证 | `<base64url(payload)>.<base64url(sig)>` + Ed25519 验签（公钥硬编码）；设备指纹 v2；防时钟回拨（`lastseen` 只进不退 + 服务器 Date 校准）；refreshGate 判 active/expired + 服务端吊销 | `dist-electron/license.js:30-44`（license.ts 导出面：LicenseService/verifyLicense/getDeviceFingerprint/effectiveNow/getGateInfo…）；`docs/archaeology/03:195-199` |
| F32 | 设备身份与托管凭证 | Ed25519 设备密钥对（DER + safeStorage 加密存 `device-identity.json`）；`signSession` 签名换托管 AI 短期凭证 | `dist-electron/deviceIdentity.js:30`（deviceIdentity.ts 等 5 段）；`docs/archaeology/03:201-204` |
| F33 | 账户与积分 | `account:register/login(auto)/profile/updateName/plans/subscribe/checkout:refresh/logout`；积分配额与 402 话术联动 | `dist-electron/main.js:188879`（account.ts）`:189607`（updater 相邻段）；IPC 面 9 条 |
| F34 | 凭据保险箱 | `safeStorage` 加密存储 + `keychainPreflight`（macOS 原生预检）+ secret 引用注入（变更触发 config 重写 + sidecar 重启）；`settings:secrets:*`/`settings:provider:*` | `dist-electron/secrets.js:30`（secrets.ts）；`main.js:178762`(credentialStorage)`178765`(keychainPreflight)`:178924`(license)`179178`(airplane)`179244`(pathGuard)`179272`(opsConfig) |

| F45 | 内置 AI 提供商目录与本机模型 | 27 家 provider 常量（11 家 `cn` + 14 家 `global` + 2 家 `local`），带 `envKey`/`compatBaseURL`/模型清单；`local` 组 = LM Studio（127.0.0.1:1234）+ Ollama（127.0.0.1:11434），语义为「数据不出本机」；`settings:provider:added:*`/`custom:*`/`secrets:*` 增删改 + 一键拉取可用模型列表 | `dist-electron/main.js:178371-178655`（AI_PROVIDERS + findProvider/providerKeyField/resolveModel）：`:178377-178482`（cn 11 家）`:178498-178617`（global 14 家）`:178622-178637`（local 2 家）；渲染端调用点 `dist/assets/index-BmQwbqB5.js`（`providers:live` / `settings:provider:added:list`） |

### G. 技能（2 项）

| # | 功能 | 职责 | 关键文件 path:line |
|---|---|---|---|
| F35 | 技能库与安装 | `skills:list/get/install/installMany/uninstall/importCustom/saveCustom/deleteCustom/restoreCustom`：本地技能包（zip 校验、manifest、资源树） | `dist-electron/legalSkills.js:9750-10203` |
| F36 | 技能资源检索 | `list_skill_resources` / `read_skill_resource` / `search_skill_resources` 三个 MCP 工具（供模型检索技能配套资料） | `dist-electron/mcp/firstPartyServer.js:2030/2037/2067` |

### H. IM 与运维（5 项）

| # | 功能 | 职责 | 关键文件 path:line |
|---|---|---|---|
| F37 | 微信助手 | 直连 iLink bot（`CHANNEL_VERSION 2.4.10`）：QR 登录（get_bot_qrcode→poll 状态机）→ long-poll `getupdates` 游标收信（文本/语音、五级去重）→ AI 回复经隐私审计 → 自动建待办/日程；凭据 `weixin-assistant.json`（safeStorage） | `dist-electron/weixin.js:6220`（weixin.ts 段起点）`:6221`（base url）`:6222`（版本）；`docs/archaeology/03:188-193` |
| F38 | 自动更新 | electron-updater + `update:check/download/install/state/meta` + 断点续传恢复（updaterResume） | `dist-electron/main.js:188645`（updaterResume）`:189607`（updater.ts） |
| F39 | 离线模式 | `airplane:get/set`：开启即 abort 在跑任务，所有出站/SSE 经 `assertOutboundAllowed` 拦截 | `dist-electron/main.js:179178`（airplane.ts）；`docs/archaeology/03:73` |
| F40 | 支持与诊断 | `support.ts`：日志打包/环境快照（不落凭据）+ `app:version`/`app:preferences:*`/`onboarding:*` | `dist-electron/main.js:188812`（support.ts）`:194298-194322`（偏好文件）`:188469`（navGuard）|

| F44 | 后台运行与系统托盘 | 关闭窗口可「后台运行」→ 驻留托盘继续工作（微信助手保持在线）；托盘菜单/双击还原窗口；`runInBackground` 偏好持久化（`app-preferences.json`，含旧记录迁移）；关托盘即销毁；退出路径按偏好决定是否 `app.quit()` | `dist-electron/main.js:194341-194421`（tray 创建/菜单/偏好读写/销毁）`:194491`（关窗分支）`:195233-195242`（退出清理）；`app:preferences:get/set` 通道 |

### I. 壳 / 打包 / 校验（3 项）

| # | 功能 | 职责 | 关键文件 path:line |
|---|---|---|---|
| F41 | 渲染端工作台 UI | React 单页：对话、案件、客户、文档、日程、待办、法规库、证据目录、脱敏审阅、Skill 编辑、账户/许可/设置、引导 | `dist/assets/index-BmQwbqB5.js`（735KB 单包；`dist/index.html` title）；页面名证据见该包内 `cases:*`/`docs:*`/`laws:*`/`redaction:*` 调用点 |
| F42 | 导航/路径/消毒守卫 | `navGuard`（will-navigate 白名单 + 外部链接拦截）、`pathGuard`（目录越界拒绝）、`sanitizeHtml`（渲染端 HTML 白名单） | `dist-electron/navGuard.js:30`；`pathGuard.js:30`；`sanitizeHtml.js:30` |
| F43 | 打包与校验链 | 手工换皮（文本 MAP 顺序替换 + 10 个 md 改名 + 字标/图标重生）→ 手工 ICO → rcedit → electron-builder NSIS（`signAndEditExecutable:false`）；`verify.ps1`（旧标识残留扫描 + 48 文件 SHA-256 + 启动检查 + `-FullInstall` 装/卸链）；`integrity-hashes.txt` | `build/rebrand.mjs`、`build/make-ico.mjs`、`build/repack/package.json`、`build/app-dir/`；`verify.ps1:22-99`；`integrity-hashes.txt`；`docs/archaeology/04:29-52` |

---

## 3. 逐项对照表（45 项）

> 图例：✅ 已等价实现 ／ ◐ 部分 ／ ❌ 未实现 ／ ➖ 不适用。
> 主仓证据 = `juscite/` 内 path:line（工作树现态）；`[壳]` 行按 `docs/feature-checklist.md` 口径（壳 bundle 零影响保留）。

| # | 功能 | 四态 | 主仓证据 path:line | 缺口明细 |
|---|---|---|---|---|
| F01 | sidecar 生命周期 | ◐ | `runtime/src/delegate/opencode-runtime.ts:82`（OpencodeSidecar）`:141-221`（start/generation）`:343-377`（waitReady 双探测）`:379-396`（stop/restart） | 无 lease 化重启（`acquireLease/restartWhenIdle`）——凭证/配置变更时会打断在跑 turn；无「占用则探活复用残留实例」分支（直接 freePort/preferred）；无 240s 等 stall 判定（在 turn 侧） |
| F02 | `opencode.json` 生成 | ✅ | `opencode-runtime.ts:223-310`：`:226-228`（external_directory allow）`:239`（静态 deny bash/edit/write/apply_patch）`:244-250`（headerTimeout/chunkTimeout false）`:252-263`（models 多条目 + limit）`:271-307`（mcp 段） | —（主仓另加：API Key 走 `{env:...}` 不落盘 `:174-176`；legal 指引写入 AGENTS.md `:320-341`） |
| F03 | sidecar env / XDG | ◐ | `opencode-runtime.ts:146-181`（XDG 四目录 + OPENCODE_CONFIG + OPENCODE_SERVER_PASSWORD + key env） | 缺 `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX=131072`；缺托管短期凭证（session token）注入位；MCP secret 注入走 runtime 侧 provider（`mcp/provider.ts:318`），不经 `JUSCITE_MCP_*` 环境注入 |
| F04 | agent 提示词装载 | ❌ | 全仓 `.opencode/` 零命中（glob `**/.opencode/**` = 0）；仅 `opencode-runtime.ts:320-341` 写 `AGENTS.md` 项目规则 | 10 个 agent md 全缺：主助手禁工具约束、5 个法律子代理、深研四件套温度参数；`routeAgent`/主助手 id 语义（`agents.js:30`）无对应 |
| F05 | 会话创建与映射 | ✅ | `runtime/src/server/thread-ops.ts:86/:129/:502`（`opencode_session` 映射 + kernel fork/compact）；`delegate/opencode-client.ts:100-107`（sessionCreate） | —（映射落 DB 而非内存 LRU；无「换案即弃」语义，需在案件域落地时补） |
| F06 | 全局 SSE 泵 | ✅ | `delegate/opencode-client.ts:62-96`（ensurePump + pump + generation + 退避 1s→30s）`:119-139`（prompt_async 组装）`:191-195`（toolIds） | 退避策略不同（opencode 版固定 1s；主仓指数封顶 30s——行为更保守，建议沿用主仓）；无 150ms drain 节拍（主仓按事件直推 + 壳侧 16ms/60 条批量） |
| F07 | 结构化输出 | ❌ | `runtime/src` 无 `json_schema` 命中（grep 26 处 structured 均为业务结构体，非 prompt 契约） | 缺 `format:{type:"json_schema"}` 注入、`StructuredOutput` part 解析、SSE 丢事件时 `session.message` 轮询恢复 |
| F08 | 每请求工具白名单 | ✅ | `runtime/src/server/tool-allowlist.ts:41-53`（LEGAL_TOOL_NAMES 11 个）`:1-30`（EXACT-NAME 纪律、单层 server 前缀剥离）`:105-110`（外部工具名 catalog 结算登记）；调用侧 `delegate/opencode-delegate.ts:623` | 实现方式不同：主仓 = 静态具名白名单 + kernel 全关；opencode 版 = 每请求 `tool.ids()` 动态全关 + 前缀白名单。主仓更严，但**新工具族必须显式登记**，否则「注册了但被拒」 |
| F09 | 中断/重试/错误话术 | ◐ | `delegate/turn-manager.ts`（interrupt/steer 收敛）；`contract/types.ts:313-347`（17 错误码 + 409 conflict）；`server/user-input-gate.ts:116`（中断收敛 cancelled） | 缺：402/401/403/429 → 中文话术与 `quota` 分类（opencode 版 `aiFailure`）；缺「网络类或空回复最多 3 次（abort→新 session→重发）」重试策略；缺 stall 超时后主动 abort 的终态语义；缺**工具调用失败可视**（对话内失败警示 + 悬停显示原因与耗时 + 写本地日志，v0.1.3）；缺**保存失败回滚**（阶段/日程/待办保存失败提示原因并恢复原状态，v0.1.1） |
| F10 | 应用级任务恢复 | ❌ | `cli/serve-entry.ts:403-413`（crash sweep 只把遗留 running turn 收敛 aborted）；`store/db.ts:38` | 缺 `AiContinuationStore`（任务快照 JSON + 作用域校验 + 「继续」prompt 模板）；缺「只读打开 sidecar `opencode.db`，按 session/message/part + json_extract 重建现场」 |
| F11 | 本地法规库 | ❌ | 无（`store/db.ts:147-201` 仅 threads/turns/items/events/attachments/memories；无 legal.db/清单/增量/更新；壳 asar `laws:search` **MISS**，正控全 HIT） | 全新子系统：清单验签、断点续传、delta 增量、原子替换 + 库校验、FTS + 分面 + 效力状态、`laws:*` 7 端点；**另缺对话侧门控**（v0.4.2：未就绪时提示 + 提供下载入口 + 保留草稿 + 装完可重试）与法规阅读页排版 |
| F12 | 第一方 MCP 6/24 | ❌ | 无 `mcp-legal-data|mcp-case|mcp-workspace|mcp-doc|mcp-schedule|mcp-compliance` 注册（`mcp/config.ts:184-198` 仅文件配置 + `opencode-runtime.ts:271` 仅 `juscite-gui` 一家） | 6 个 stdio server（含只读 DB、行分隔 JSON-RPC、隐私网关前置、异常脱敏）与 24 个工具全缺；与主仓 50+ 个 `juscite-gui` 工具是两套面 |
| F13 | 第三方三家 MCP | ◐ | `mcp/provider.ts:318/:355`（pkulaw 初始化同步等待）；`mcp/pkulaw-fallback-auth.ts:37-45`（9 endpoint 白名单）；`mcp/config.ts:51-56`（servers/search/primaryLegalSource） | 有传输/检索/兜底鉴权，但缺：三家插件目录常量（10/9/1 子 server + 中文标签 + 默认开启矩阵）、字段级 secret 管理、GUI 安装/开关/健康检查（`mcp:center:*`、`mcp:plugins:*`、`mcp:custom:*`） |
| F14 | 中文分词/RRF | ◐ | `mcp/tool-search.ts`（BM25 + auto 阈值 24/topK 5-10/minScore 0.15）；`knowledge/knowledge-sqlite-index.ts:349`（FTS5） | 缺 `Intl.Segmenter` 中文分词 + 概念短语 + 停用词表；缺多路 RRF 融合（`search_laws_batch`） |
| F15 | 引文抽取落账 | ◐ | `knowledge/citation-engine.ts:8-37`（GB/T 7714 类型/字段）、`citation-verifier.ts`（校验）；`tool-allowlist.ts` 知识族 | 缺：从 MCP 工具输出启发式抽取（键名候选表/效力状态正则/provider 前缀推断）+ `citation` 表落账 + 前端引用面板数据面 |
| F16 | 深度研究编排 | ◐ | `mcp/research-workflow.ts:86-87`（首选来源中文标签 + 工作流提示词）；`knowledge/legal-external-search.ts`（29KB 外源检索） | 缺多阶段编排器（发现 3 并发 / 图谱 / 审计 / 补查 / 合并 / 分片核验 4 并发 / 台账 / 综合）、研究台账表与状态机、阶段级独立会话 |
| F17 | 本地语义检索 | ❌ | 无 onnxruntime/transformers 依赖与代码（`runtime/package.json` 仅 MCP SDK + opencode SDK + better-sqlite3） | 缺 embedding/rerank 模型装载、向量检索、与 FTS 的混合排序；引入需加 2 个原生依赖 + 模型分发策略 |
| F18 | 案件工作台 | ❌ | 无（`store/db.ts` 无 case/case_party/case_stage_event/case_note 表；壳 asar `cases:list` **MISS**，正控全 HIT） | 19 个端点 + 4 张表 + 案件文件工作区（`documents/evidence/notes/outputs` + `case.yaml` + 案件级 `AGENTS.md` 与待办回写）+ 前端页面全缺；**另缺建档三入口**（委托合同 AI 识别填表 / 导入材料文件夹「原文件不复制不移动」/ 空白新建）、**先只读预扫材料确认后才建案**（不留半成品）、同名客户不串案、删案安全校验 |
| F19 | 客户/当事人/利冲 | ❌ | 无（无 client/conflict_check 表，壳无 `clients:*`/`parties:*`/`conflict:*`） | 3 组端点、2 张表、利冲命中规则与裁决状态机 |
| F20 | 文书库 | ◐ | `[壳]` 文书能力在 `docs/feature-checklist.md:81-83`（G4 导出/G5 模板/G6 写作辅助）；`runtime/src/tools/document-skill.ts:60-62`（docx/pdf/xlsx 操作面） | 缺「库」语义：`document`/`document_version`/`doc_ai_turn` 表、版本回滚、回收站/恢复/purge、FTS 搜索、`docs:*` 16 端点；导出（生成）已等价 |
| F21 | 证据与证据目录 | ❌ | 无（无 evidence/evidence_catalog/evidence_fts 表，壳无 `evidence:*`） | 证据打标、目录生成/保存/导出、证据文本 FTS、AI 填充回填全缺 |
| F22 | 日程/待办/提醒 | ◐ | `[壳]` `schedule:status`（`docs/feature-checklist.md:71` F1 仍 ◆）；thread 级 `todo_write`/`todo_list`（`server/gui-tools.ts`）；壳 asar 无 `conflict:check`/`parties:list` | 缺案件级待办表与端点（`tasks:*` 8 条）、日程表与端点（`schedule:*` 5 条）、`ReminderScheduler` 60s 扫描 + 系统通知去重；**另缺日历交互面**（右键编辑/删除、日历内新增、已完成待办可勾选恢复、按截止日查看与勾选、未排期一键排期、案件待办完成进度、逾期/临期标记）与「时间线节点同步为日程（含提醒）」 |
| F23 | 审计链 | ❌ | 无（`runtime/src` 内 `audit` 仅出现在注释/审计文档名；壳 asar `audit:append`/`audit:list` 双 **MISS**，正控 8/8 HIT） | HMAC 链式审计（append/list）+ **链完整性校验返回 `{rows, chainOk}`**（`main.js:182560`）+ 安全审计中心 UI（最近 200 条、按「AI 脱敏/本地操作」筛选）全缺 |
| F24 | 材料导入与抽取 | ❌ | 无 `docparse/ingest|importCase|extractCase` 对应；`attachments/` 只做单文件上传/OCR | 扫目录建案、材料解析入库、合同要素识别、自动填充四端点全缺（依赖 F18/F21/F25） |
| F25 | 多格式解析 | ◐ | `knowledge/text-extractor.ts:5-10`（docx ZIP-XML / xlsx / pdf-parse / OCR 回退）`:41-87`；`attachments/attachment-ocr.ts`；`tools/document-skill.ts:60-62` | 覆盖 docx/xlsx/pdf 文本，但缺：PDF 版式与表格结构（opencode 版自研 26k 行）、老 `.doc`（主仓靠 OCR/legacy 转换）、`mdtable` 归一 |
| F26 | docx 导出 | ✅ | `tools/document-skill.ts:60`（`docx/from-markdown` 由 office-runtime 生成）+ `:388-410`（内联内容契约） | —（生成路径不同：office-runtime/Python vs `docx` npm；产物等价，样式模板走 G5 模板系统） |
| F27 | 附件文件面 | ✅ | `attachments/attachment-store.ts`、`server/attachments.ts`、`delegate/attachment-turn.ts:171`（OCR）+ `mcp-server.ts:2230-2280`（attachment 三工具） | 主仓 attachments 以 base64/from-file 入内容寻址存储，等价；opencode 版另有 `files:imageData/open` 直读本地文件，属壳侧便利面（并入 P5） |
| F28 | 隐私出站网关 | ❌ | 仅 `memory/memory-policy.ts:25`（敏感词拒绝写入）——不是出站网关；壳 asar 正负控探测中 `privacy:preflight` **MISS**（正控 8/8 HIT，见 §6.1） | **14 类**敏感信息规则全缺（姓名/机构/案号/身份证/手机/座机/银行卡/邮箱/地址/护照/统一社会信用代码/车牌/密钥令牌/本地路径，`main.js:158168-158183`）+ 稳定化名 + 占位符往返还原 + pending 请求 5 端点 + 规则 CRUD/导入导出 + `case-redaction-v1` 策略版本 + 出站明细留存（场景/渠道/命中数/前后字数） |
| F29 | 脱敏审阅工作台 | ◐ | `server/data-compliance.ts:45-46/:588-620`（`desensitize` 模式 + 产物键 + 进度）；`tools/data-compliance-tool.ts:11-127` | 有「任务式脱敏」（Python 引擎，异步任务 + 产物下载），但缺：源/作业/审阅/衍生四态工作台（批量、按状态筛选、后台进度与待办数）、页面级审阅（page/thumbnail/decision + 新增/移动/删除遮盖 + 撤销重做 + 批量确认）、**印章与人脸检测遮盖**、**输出前自动残留检查**、**纯图片式副本输出**（剥离文字层/批注/文档属性）、**加密 PDF 本机密码解锁**（不保存不写日志）、实体检测与 docx 归一、OCR sidecar 协议、打印转 PDF、AI 交付前置 |
| F30 | 脱敏策略/实体库 | ❌ | 无（`data-compliance` 策略由 vendor Python 引擎内部持有） | privacy_context/privacy_rule/privacy_entity 三表 + 稳定化名映射 + pending_ai_request 全缺 |
| F31 | 许可验证 | ❌ | 无（全仓 `license|Ed25519|activation` 零业务命中） | Ed25519 验签、设备指纹 v2（MachineGuid/主板序列/SID）、防回拨 lastseen、refreshGate、吊销标记全缺 |
| F32 | 设备身份/托管凭证 | ❌ | 无 | Ed25519 设备密钥对 + safeStorage 加密落盘 + `signSession` 签名换短期凭证全缺 |
| F33 | 账户与积分 | ❌ | 无 | 9 个 `account:*` 端点、套餐/结算/积分配额、402 联动话术全缺 |
| F34 | 凭据保险箱 | ❌ | 仅环境变量注入（`cli/serve-entry.ts` 读 `JUSCITE_*`）；无 safeStorage/密钥链预检 | secret 加密存储、secret 引用语法、变更触发 config 重写 + sidecar idle 重启、`settings:secrets:*`/`settings:provider:*` 全缺 |
| F35 | 技能库与安装 | ✅ | `server/skills.ts`（列表/详情/refresh/install）、`tools/skill-catalog.ts`（34281B 目录面）、`tools/skill-injection.ts`（触发/预算/上限 3） | 主仓有 93 目录/91 SKILL.md 真树 + 注入诊断；缺 opencode 版「custom 技能编辑/恢复/删除」三通道与**技能中心交互面**（100+ 技能按十大分类浏览、搜索筛选、一键安装/更新/卸载、批量安装、新版本提示、「从空白创建」与「导入 ZIP」两入口）（并入 P5 UI 批） |
| F36 | 技能资源检索 | ✅ | `tools/skill-catalog.ts`（search/load）、`server/skills.ts` 资源树 | 等价（语义面：`search_skills`/`load_skill`/`refresh_skills`） |
| F37 | 微信助手 | ◐ | `[壳]` E5（`docs/feature-checklist.md:63`；`docs/archaeology/01:292` iLink bridge 18790 + QR + long-poll） | 通道能力等价（甚至在壳侧更完整）；缺 opencode 版的**律师域联动**：收信→自动建待办/日程、`list_cases/schedule/tasks` 的 `channel_action` JSON 协议、隐私审计场景 `weixin_assistant` |
| F38 | 自动更新 | ✅ | `[壳]` L1（`feature-checklist.md:122`；`archaeology/01:111` `gui:update-state/check/download/install`） | —（更新配置为占位域，同 opencode 版占位状态。**注**：v0.1.7 的「增量差分下载」来自 `electron-updater` 依赖自带能力（vendor 代码 `main.js:147595` 起），非应用自研——不构成缺口，主仓壳同为 electron-updater 系） |
| F39 | 离线模式 | ❌ | 无（grep `airplane|offline` 在 `runtime/src` 零业务命中） | 全局开关 + 出站/SSE 拦截 + 开即 abort + 设置页开关全缺 |
| F40 | 支持与诊断 | ◐ | `[壳]` L2/L3（`feature-checklist.md:123-124`：error-report 置空 token、log:error/get-path/open-dir） | 缺一键诊断包（日志+环境+版本+DB 状态打包，禁含凭据）、**首次启动向导（约 2 分钟产品指引，可在「设置→帮助与反馈」重看）**、onboarding 状态机；壳 asar `onboarding:get` **MISS** |
| F41 | 渲染端工作台 UI | ❌ | 主仓壳 UI 为 Kun 版页面集（`archaeology/01:95-113` preload 通道面），壳 asar 全候选通道 MISS（§6.1） | 全部业务域页面/组件需新建：案件、客户、文书、日程、证据、法规库、脱敏审阅、账户/许可、Skill 中心、**安全审计中心**、**提供商目录与本机模型**、**外观设置（4 款内置背景：雾光蓝/玻璃潮汐/珊瑚脉冲/午夜流光，`dist/assets/` 内 `aurora-mist`/`glass-tide`/`coral-pulse`/`midnight-flow` 四图实证）**；与 `M1 UI 不变` 正面冲突 |
| F42 | 导航/路径/消毒守卫 | ✅ | `runtime/src/server/path-guard.ts`（1589B）；`[壳]` 侧导航与 IPC 白名单（`archaeology/01:66` ENDPOINTS 白名单） | 主仓等价（路径守卫 + 壳端 method/path 白名单 + 渲染端 sanitize 由壳持有） |
| F43 | 打包与校验链 | ➖ | 主仓更优：`packaging/`（asar 同源重打 + NSIS + 便携 zip + 哈希基线 165 文件 + `tools/verify.ps1` `-TestRun`）、`probes/probe-b9-consistency.mjs`（113 checks） | 不做移植：opencode 版产线含「手工 asar 重建 + 手工 rcedit + 文本换皮」的不可审计步骤（`archaeology/04:52` 明载重建命令未留档），主仓产线已用同源重打 + 机检替代；仅吸收 `make-ico.mjs`（PNG-in-ICO 零依赖装配）为可选工具——但主仓已有图标资产，价值低 |

| F44 | 后台运行与系统托盘 | ❌ | 壳 asar 正负控探测：`runInBackground` **MISS**（正控 8/8 HIT，见 §6.1）；`Tray(` 有 SUBSTR 命中但归属未定（U13） | 「关窗后台运行 + 托盘驻留 + 偏好持久化 + 退出路径分支」四件套全缺；opencode 版代码证据 `main.js:194341-194421` |
| F45 | 提供商目录与本机模型 | ◐ | `runtime/src/mcp/config.ts:51-56`（仅 `primaryLegalSource` 三家）；模型面在 `server/model-face.ts:21-58` + `cli/serve-entry.ts:255`（多模型 provider，但目录由配置/环境给定） | 缺 27 家 provider 常量目录（含 `envKey`/`compatBaseURL`/模型清单）、**本机模型组（LM Studio 1234 / Ollama 11434，「数据不出本机」语义）**、一键拉取可用模型列表；壳 asar 探测 `settings:provider` 系通道未覆盖此目录 |

**计数**：✅ 10（F02/F05/F06/F08/F26/F27/F35/F36/F38/F42）／◐ 14（F01/F03/F09/F13/F14/F15/F16/F20/F22/F25/F29/F37/F40/F45）／❌ 20（F04/F07/F10/F11/F12/F17/F18/F19/F21/F23/F24/F28/F30/F31/F32/F33/F34/F39/F41/F44）／➖ 1（F43）。合计 45。

---

## 4. 移植方案（每缺口一节）

> 通用约束（每节默认继承，不再重复）：
> ① **落点一律在 `runtime/src/`**，按域建模块；HTTP 端点在 `runtime/src/server/http-server.ts` 注册（`router`），MCP 工具在 `runtime/src/tools/mcp-server.ts` 定义 + `server/tool-allowlist.ts` **先登记具名**；
> ② **事件不得新增 kind**：复用既有 32 kind（工具类走 `tool_call_started/finished`、状态类走 `item_updated`/`thread_updated`），仅在 payload 里加字段——改 kind 枚举即破坏壳渲染端与 `probes/probe-regress-event-shape.mjs`；
> ③ **审批门兼容**：新增工具必须声明 policy（`auto` 进 `AUTO_POLICY_TOOL_NAMES`，写操作走 `on-request` 停车），不得绕过 `server/approval-gate.ts`；
> ④ **凭据零落盘/零打印**：只走 `{env:...}` 引用与运行时内存，报告/日志/探针输出一律打码；
> ⑤ 每个缺口落地即固化探针（`probes/probe-p*.mjs`）+ `docs/defect-probe-map.md` 登记 + `feature-checklist` 新行。

### 4.1 F01 sidecar lease 化重启（◐）
- **落点**：`runtime/src/delegate/opencode-runtime.ts`（加 `acquireLease()/releaseLease()/restartWhenIdle()`，`onExit` 已有 `:99-102` 可复用）。
- **依赖**：无（F34 凭据变更要靠它，但可先行）。
- **冲突**：`restart()` 已在 `:393-396` 被调用方依赖——新增 lease **不能改变** `restart()` 立即重启语义，只能新增「排队」路径；`generation` 守卫（`:142-143`）已存在，lease 释放后重启须再 bump。
- **验收断言**：`probes/probe-p0-lease.mjs` — ① 持 lease 期间调用 `restart()` → 不进 `stopped`，不杀子进程；② 释放后 ≤1s 完成重启且新端口/新口令；③ 重启期间 `ensureReady()` 返回旧 endpoint 不抛错；④ 生成号递增使旧 SSE 泵停止（`opencode-client.ts:49-54` 复位）。
- **风险**：中（生命周期竞态）。**工作量**：M。

### 4.2 F03 sidecar env 补全（◐）
- **落点**：`opencode-runtime.ts:146-181` env 块。
- **依赖**：F32/F34（托管 token 与 secret）。
- **冲突**：`JUSCITE_PROVIDER_API_KEY` 已是主仓契约（`:176`），新增 `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` 只加不减；若同时存在托管 token，需明确优先级（建议：托管 token > 本地 key，且日志只报「来源类型」）。
- **验收断言**：`probes/probe-p0-env.mjs` — ① 子进程 env 含 `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX=131072`；② 四 XDG 目录均落在 `<dataDir>/opencode-runtime/*` 且非默认 home；③ `opencode.json` 正文无明文 key（正则扫描 `sk-`/`Bearer `）；④ 托管 token 模式下 provider `apiKey` 仍为 `{env:...}` 形态。
- **风险**：低。**工作量**：S。

### 4.3 F04 agent 提示词装载（❌）
- **落点**：新 `runtime/src/delegate/agent-prompts.ts`（内置 10 份提示词常量）+ `opencode-runtime.ts:141-157` 启动时写 `<configDir>/.opencode/agent/*.md`（cwd=configDir，`:165` 已注释说明自动加载）。
- **依赖**：F02（cwd/configDir 已就位）、F08（工具禁用在提示词层与白名单层双写）。
- **冲突**：① 主仓 `AGENTS.md` 已占用项目规则位（`:320-341`），agent md 属不同加载面，勿混写；② 提示词里的工具名必须与 `LEGAL_TOOL_NAMES` **逐字一致**，否则模型点名不存在的工具；③ 深研四件套的 `temperature/top_p/reasoningEffort` 需在 1.19.5 的 agent frontmatter 上复核（`archaeology/03:95-107` 第 1/2 项）。
- **验收断言**：`probes/probe-p0-agents.mjs` — ① `<configDir>/.opencode/agent/` 下 10 文件存在且 frontmatter 可解析；② 主助手 agent 的 `tools` 全 false（除白名单工具）；③ `/experimental/tool/ids` 与实际可调用集合交集 == 白名单；④ 子代理调用产生 `childThread/childTurn`（与 A8 探针同型）。
- **风险**：中（提示词内容差异会改产出行为，需 A/B 对比基线）。**工作量**：M。

### 4.4 F07 结构化输出（❌）
- **落点**：`opencode-client.ts:119-139`（`sessionPromptAsync` 加第五参 `format`）+ `delegate/opencode-delegate.ts`（解析 `StructuredOutput` part）+ 新增 `sessionMessage()` 轮询恢复（`opencode-client.ts` 新增方法）。
- **依赖**：F06（SSE 泵）。
- **冲突**：① prompt body 形状是 1.19.5 契约，`format` 字段在 1.18.31 存在但 schema 校验不同，需实测；② 结构化输出会改变 `message.part.updated` 的 part 类型集合——壳渲染端遇到未知 part 必须不崩（需在 `server/events.ts` 过滤未知 part）。
- **验收断言**：`probes/probe-p0-structured.mjs` — ① 带 schema 的 turn 产出合法 JSON 且 `metadata.valid !== false`；② 故意断流（kill SSE）后轮询恢复能取回同一结果；③ 无 schema 的 turn 行为零变化（回归 F06）；④ 失败时 `turn_failed` 带具名 code，不静默。
- **风险**：中高（依赖内核行为）。**工作量**：M。

### 4.5 F09 重试与错误话术（◐）
- **落点**：新 `runtime/src/delegate/ai-failure.ts`（分类）+ `turn-manager.ts`（重试策略：网络/空回复 ≤3 次，abort→新 session→重发；业务错误不重试）。
- **依赖**：F06、F07（空回复判定）。
- **冲突**：① 主仓已有 17 个稳定错误码（`contract/types.ts:313-347`），新分类**必须映射到既有码**，不得新增码；② 「新 session 重发」会改变 `opencode_session` 映射——需同步 `threads.opencode_session` 并在事件里保持 threadId 不变（壳按 threadId 渲染）。
- **验收断言**：`probes/probe-p0-retry.mjs` — ① 注入 502 → 重试次数 ≤3 且总耗时上限内收敛为 `turn_failed`；② 402 映射为 `quota` 话术且不重试；③ 重试后 thread 历史无重复消息（seq 连续、无空洞）。
- **风险**：中。**工作量**：M。

### 4.6 F10 应用级任务恢复（❌）
- **落点**：新 `runtime/src/delegate/ai-continuation.ts`（任务快照仓储，仿 opencode 版 `main.js:158094-158137`）+ `runtime/src/store/kernel-db-reader.ts`（只读打开 sidecar `opencode.db` 的 session/message/part）。
- **依赖**：F01（sidecar 定位）、F05。
- **冲突**：① **对内核内部 schema 的硬依赖**是本项最大风险（`session(directory)`/`message.data`/`part.data` 用 `json_extract`）——1.19.5 的 schema 必须实测锁定，并在读不到时 fail-soft 返回空而不是崩；② 只读打开必须用 `readonly + fileMustExist`，绝不写内核库；③ 恢复出的文本进入 UI 前必须过脱敏/占位符还原链（F28）。
- **验收断言**：`probes/probe-p0-continuation.mjs` — ① 杀进程后重启，`/v1/threads/:id` 仍能给出中断现场（text/reasoning/tool）；② 作用域（caseId/documentId/sessionId）不符时拒绝恢复且具名报错；③ 内核库 schema 变更时返回空 + 诊断日志，不抛栈。
- **风险**：高（跨进程 schema 耦合）。**工作量**：L。

### 4.7 F11 本地法规库（❌）
- **落点**：新 `runtime/src/laws/`（`manifest.ts` 验签 / `store.ts` 只读 DB / `updater.ts` 下载·增量·原子替换 / `search.ts` FTS+分面）+ `server/laws.ts`（7 端点 `laws:status|facets|search|get|update:check|update:install|openSource`）+ 3 个 MCP 工具（`search_laws`/`get_law`/`get_law_article`）。
- **依赖**：F18（案件内引用场景）、F13（外源互补）、F34（下载域与凭据）。
- **冲突**：① 需要签名清单来源（托管域）——**主仓现无该服务**，缺服务时应以「库不存在」具名态降级而不是空搜索结果；② 大文件下载要过 `retrieval-limit`/磁盘预算；③ 新增 `search_laws` 等工具名必须在 `tool-allowlist.ts` 具名登记，否则内核侧被拒（`tool-allowlist.ts:1-11` 的教训）。
- **验收断言**：`probes/probe-p1-lawdb.mjs` — ① 清单验签通过→库安装→`laws:status` 报 dataVersion/documentCount；② 篡改清单 sha256 → 具名拒绝安装；③ 断网续传（Range）从中断处继续且最终哈希一致；④ `laws:search` 命中含条文号与效力状态；⑤ 无库时端点返回 `lawdb_unavailable`（不返回空数组）。
- **风险**：高（外部数据面 + 大文件）。**工作量**：L。

### 4.8 F12 第一方 MCP 6 server / 24 工具（❌）
- **落点**：新 `runtime/src/mcp/firstparty/`（每 server 一个模块，transport 用 `@modelcontextprotocol/sdk` 1.32.2 复用主仓现有依赖，**不照抄手写 JSON-RPC**）+ `opencode-runtime.ts:271` mcp 段按 server 注册（`type:'local'`, `command:[process.execPath, serverScript, id]`, env 走 `JUSCITE_MCP_FIRST_PARTY`）。
- **依赖**：F18（案件/证据/文书库表）、F11（法规库）、F22（日程待办）、F21、F28（除 legal-data 外强制过隐私网关）。
- **冲突**：① 与主仓 `juscite-gui` MCP 面**并存**——工具名不得重名（主仓已有 `knowledge_*`/`memory_*`，opencode 版 `search_documents` 等要加域前缀）；② 24 个工具全部要进 `tool-allowlist`；③ 内核 `timeout` 需按 server 区分（法规库 600s / 其余 10-15s），见 `opencode-runtime.ts:296-303` 的现有取值逻辑。
- **验收断言**：`probes/probe-p3-firstparty.mjs` — ① `initialize` 回显 protocolVersion 与 host 一致；② 24 个工具逐个最小调用成功（逐工具断言，勿只测一个）；③ 只读 DB 打不开时 `isError` 而非崩溃；④ 出站参数经隐私网关（含占位符还原断言）；⑤ 异常信息截断 ≤500 字且不含路径外的敏感串。
- **风险**：高（24 工具 × 数据面）。**工作量**：XL。

### 4.9 F13 第三方三家 MCP 目录与 GUI（◐）
- **落点**：新 `runtime/src/mcp/catalog.ts`（三家 10/9/1 server 常量 + 中文标签 + defaultOn 矩阵 + 字段 schema）+ `server/mcp-center.ts`（`mcp:center:list|health`、`mcp:plugins:toggle|uninstall|import-legacy`、`mcp:custom:list|remove|toggle`）+ secret 写入走 F34。
- **依赖**：F34（secret）、F02（mcp 段生成）。
- **冲突**：① 主仓 `mcp/config.ts` 是**文件配置**（`JUSCITE_MCP_CONFIG`/`mcp.json`），新增 GUI 管理面必须**回写同一份配置**，不能另立存储；② runtime 侧 `mcp/provider.ts` 持有 SDK 客户端与凭据（`:318`），GUI 开关必须触发 provider 重建而不是重启整个 runtime；③ `pkulaw` 兜底鉴权只准用于 9 个官方 endpoint（`pkulaw-fallback-auth.ts:37-45`），GUI 自定义 URL 不得复用兜底 token。
- **验收断言**：`probes/probe-p3-mcpcenter.mjs` — ① 三家默认矩阵与常量逐条一致（10/9/1）；② 关闭某 server → `opencode.json` mcp 段对应键消失且 provider 目录同步；③ secret 只以 `{env:...}` 出现，配置正文零明文；④ 自定义 stdio server 命令行解析（引号/转义）与 opencode 版 `parseCommandLine` 行为一致（含未闭合引号报错）。
- **风险**：中高。**工作量**：L。

### 4.10 F14 中文分词与 RRF（◐）
- **落点**：`runtime/src/mcp/tool-search.ts` 旁增 `zh-segmenter.ts`；`runtime/src/laws/search.ts` 内实现多路召回 + RRF。
- **依赖**：F11。
- **冲突**：BM25 参数已是契约（`mcp/config.ts:58-66`，探针 `probe-b3-pkulaw` 守卫），分词只能作为**查询侧预处理**，不得改变 BM25 打分公式。
- **验收断言**：`probes/probe-p3-segment.mjs` — ① 同一 query「劳动合同 解除 经济补偿」分词后召回集合 ⊇ 未分词集合；② RRF 融合 top-1 在人工标注三条用例上正确；③ 停用词命中不造成 0 结果。
- **风险**：中。**工作量**：M。

### 4.11 F15 引文抽取与落账（◐）
- **落点**：新 `runtime/src/knowledge/citation-extractor.ts`（键名候选表 + 效力正则 + provider 推断）+ `store/db.ts` 增 `citation` 表 + turn 收尾钩子落账。
- **依赖**：F12/F13（工具输出来源）、F06（turn 收尾事件）。
- **冲突**：① 主仓 C3 已用 GB/T 7714（`citation-engine.ts`）——抽取结果必须**转成同一引文形状**再落账，不得出现两套引文结构；② 效力状态白名单（现行有效/已修订/已废止/存疑）与 `normalizeCitation`（opencode 版 `main.js:177402-177413`）一致，未知状态一律「存疑」。
- **验收断言**：`probes/probe-p3-citation-extract.mjs` — ① 喂 3 条不同 provider 的 MCP 输出 → 抽取条数/去重正确；② 非法 status 归一为存疑；③ GB/T 7714 字段可渲染；④ 无引文的 turn 零副作用。
- **风险**：低。**工作量**：M。

### 4.12 F16 深度研究编排（◐）
- **落点**：新 `runtime/src/research/`（`graph.ts` 阶段编排 / `record.ts` 台账 / `verifier.ts` 分片核验）+ 复用 `mcp/research-workflow.ts` 提示词。
- **依赖**：F12、F13、F11、F15、F18（台账落案件）。
- **冲突**：① 阶段并发会创建多个 kernel session——必须走 `delegation` 语义（`delegation-runtime.ts` 的预算/取消），不能裸并发；② 进度必须映射到既有 `item_updated`/`tool_call_*` 事件，壳渲染端不认新 kind；③ 单 turn 30min 硬上限（`opencode-runtime.ts:302` 相关旋钮）下要多 turn 分段，不能一条 turn 跑完。
- **验收断言**：`probes/probe-p3-research.mjs` — ① 一次研究产出 N 阶段记录且每阶段有独立 session 证据；② 分片核验并发 ≤4 且被取消能收敛；③ 台账可 `read/refine/update`；④ 断网/限额中途失败可续跑（不重复已完成阶段）。
- **风险**：高。**工作量**：XL。

### 4.13 F17 本地语义检索（❌）
- **落点**：新 `runtime/src/laws/semantic.ts`（embedding 装载 + 向量索引）+ `runtime/package.json` 增依赖（`onnxruntime-node` + `@huggingface/transformers`）。
- **依赖**：F11（法规库体）、F14。
- **冲突**：① 原生依赖进打包（ABI 与 Electron/Node 版本对齐，参照 `packaging/scripts/verify-native-abi.mjs`）；② 冷加载耗时（opencode 版为此把 MCP timeout 提到 600s）——主仓需在 `laws:` server 上同样放宽，否则内核先超时；③ 模型文件分发体积（数十 MB 起）与 `packaging` 产物体积预算冲突。
- **验收断言**：`probes/probe-p3-semantic.mjs` — ① 冷启动首次查询 ≤600s 且成功后 P95 ≤1s；② 语义召回与 FTS 交集/并集符合预期；③ 模型缺失时自动降级为纯 FTS 且诊断具名；④ 原生模块在打包态可加载（ABI 校验）。
- **风险**：高（依赖+体积+性能）。**工作量**：L。

### 4.14 F18 案件工作台（❌）
- **落点**：`store/db.ts` 增 `case/case_party/case_stage_event/case_note` 表 + 新 `runtime/src/cases/`（service）+ `server/cases.ts`（19 端点）+ `delegate/case-workspace.ts`（目录/`case.yaml`/案件级 `AGENTS.md`/待办回写）+ 3 个 MCP 工具（`list_cases`/`get_case`/`get_case_files`）。
- **依赖**：F19（客户/当事人）、F21（证据）、F22（待办）、F28（隐私）、F41（UI）。
- **冲突**：① **案件级 `AGENTS.md` 是 agent 上下文注入面**——主仓现在只有单一 `AGENTS.md`（`opencode-runtime.ts:320-341`），引入案件级规则意味着 sidecar 的 cwd 需随案件切换或多实例，这是架构级决策（建议：不改 cwd，改为把案件上下文拼进 turn 的 system/首条消息，与 opencode 版 `archaeology/03:51` 的做法一致）；② 19 端点命名要走主仓 `/v1/...` 风格；③ 删除案件必须级联（阶段/证据/待办/会话），且不可恢复要与文书「可恢复」区分。
- **验收断言**：`probes/probe-p2-cases.mjs` — ① 建案→目录四子目录 + `case.yaml` + `AGENTS.md` 生成；② 改待办 → `AGENTS.md` 待办区同步（幂等，二次无重复段）；③ 删案级联且 DB 无孤儿行；④ 案件上下文进模型请求（可观测断言）；⑤ 工作区路径越界（`..`）拒绝。
- **风险**：高（业务主干 + 上下文注入）。**工作量**：XL。

### 4.15 F19 客户/当事人/利冲（❌）
- **落点**：`store/db.ts` 增 `client/conflict_check` + `case_party` 索引 + `runtime/src/clients/` + `server/clients.ts` + 3 MCP 工具（`check_party_conflict` 等）。
- **依赖**：F18。
- **冲突**：利冲结果必须可解释（命中哪条案件/当事人），且与审批门解耦（利冲是业务判断，不是工具授权）。
- **验收断言**：`probes/probe-p2-clients.mjs` — ① 客户别名/反方关系 CRUD；② 利冲 check 命中给出证据行（caseId/clientId）；③ resolve 后状态流转且审计可查（依赖 F23）。
- **风险**：中。**工作量**：L。

### 4.16 F20 文书库（◐）
- **落点**：`store/db.ts` 增 `document/document_version/doc_ai_turn` + FTS5 + `runtime/src/documents/` + `server/documents.ts`（16 端点）；导出复用 `tools/document-skill.ts`。
- **依赖**：F18、F21（证据引用）。
- **冲突**：① 文书正文是 HTML/Markdown 双形态（opencode 版 `documentContent.ts`），主仓 C4 附件与 G4 导出用的是 Markdown/路径——需定一种权威形态，否则导出与 AI 侧栏会错位；② 版本回滚要重写 FTS 索引；③ 回收站保留期与「数据全新」不冲突但要写进 `M2` 说明。
- **验收断言**：`probes/probe-p2-docs.mjs` — ① 建/改/版本/回滚/回收/恢复/purge 全链；② FTS 命中标题与正文；③ 导出 docx 与 `document-skill` 产物一致（同源断言）；④ `docs:ai` 侧栏对话持久化可恢复。
- **风险**：中高。**工作量**：L。

### 4.17 F21 证据与目录（❌）
- **落点**：`store/db.ts` 增 `evidence/evidence_catalog/evidence_text` + 三个 FTS + `runtime/src/evidence/` + `server/evidence.ts`。
- **依赖**：F18、F20。
- **冲突**：证据文本落库前的脱敏/占位符链（F28）必须先跑，否则 FTS 索引里出现原始个人信息。
- **验收断言**：`probes/probe-p2-evidence.mjs` — ① 打标→目录生成→版本递增；② 证据文本 FTS 命中；③ 目录导出（含历史版本载入）；④ 含个人信息的证据文本落库前已占位化（字节级断言）。
- **风险**：中。**工作量**：L。

### 4.18 F22 日程/待办/提醒（◐）
- **落点**：`store/db.ts` 增 `task/schedule_event` + `runtime/src/schedule/` + `server/schedule.ts`（13 端点）+ `runtime/src/schedule/reminders.ts`（60s 扫描 + 去重 + 系统通知经壳）。
- **依赖**：F18。
- **冲突**：① 通知必须经壳（`[壳]` `notification:turn-complete` 既有通道），runtime 不直弹系统通知；② 与主仓 `F1 Schedule 任务`（`feature-checklist.md:71`，◆）是两套概念——建议以 `schedule_*` 命名为准，避免抢占 `F1` 的 claw 语义；③ IM 联动（F37）会写待办，需同源 service。
- **验收断言**：`probes/probe-p2-schedule.mjs` — ① CRUD + 按案件聚合；② 提醒窗口命中发一次（去重 Set 生效，二次扫描不重复）；③ 时区/跨天边界（`YYYY-MM-DD HH:mm` 解析）；④ 通知经壳通道而非 runtime 直弹。
- **风险**：中。**工作量**：M。

### 4.19 F23 审计链（❌）
- **落点**：`store/db.ts` 增 `audit_log` + `runtime/src/audit/chain.ts`（HMAC 链 + 校验器）+ `server/audit.ts`（append/list/verify）。
- **依赖**：无（但 F18/F19/F20/F29 都要写审计）。
- **冲突**：① HMAC 密钥来源必须与 F34 同源且**不落明文**；② 审计写入不得阻塞主链路（异步、失败只告警）；③ 与 `events` 表职责分离（事件是 UI 流，审计是合规账）。
- **验收断言**：`probes/probe-p1-audit.mjs` — ① append→list 顺序与序号单调；② 篡改任一行 → verify 定位到断点行；③ 密钥缺失时降级为「审计关闭」具名诊断（不静默丢）。
- **风险**：中。**工作量**：M。

### 4.20 F24 材料导入与抽取（❌）
- **落点**：新 `runtime/src/intake/`（`scan.ts` 扫目录 / `ingest.ts` 解析入库 / `extract.ts` 案件要素抽取 / `contract.ts` 合同要素）+ `server/intake.ts`（4 端点）。
- **依赖**：F18、F25、F21、F05（AI 抽取要起 turn）。
- **冲突**：① AI 抽取要走内核 turn（不能用主仓 `model-face` 直调模型，否则违反 M4「内核真实」）；② 批量导入要限流（`server/retrieval-limit.ts`）；③ 文件名/路径消毒沿用 `server/path-guard.ts`。
- **验收断言**：`probes/probe-p2-intake.mjs` — ① 扫目录返回候选并按类型分类；② 导入落 3 张表（case/document/evidence）无孤儿；③ 合同要素抽取走内核 turn（有 session 证据）；④ 非法文件名/越界路径拒绝。
- **风险**：高。**工作量**：L。

### 4.21 F25 多格式解析补强（◐）
- **落点**：`runtime/src/knowledge/text-extractor.ts` 增 PDF 版式/表格分支 + 老 `.doc` 路径 + `mdtable` 归一。
- **依赖**：F24（消费方）。
- **冲突**：① 现有 OCR 回退链（`:80-96`）不能动语义（fail-soft 返回 `''` 已有契约）；② 引入 PDF 结构解析可能新增依赖（体积 + 原生 ABI）。
- **验收断言**：`probes/probe-p4-parse.mjs` — ① 三份样本（含合并单元格表 / 双栏 / 扫描件）逐份断言抽取保真度（表格行数与单元格数）；② 纯文本 PDF 不走 OCR（耗时断言）；③ 解析失败 fail-soft 不抛。
- **风险**：中。**工作量**：M。

### 4.22 F28 隐私出站网关（❌）
- **落点**：新 `runtime/src/privacy/`（`policy.ts` 规则表 / `gateway.ts` preflight+占位符替换与还原 / `pending.ts` 挂起请求 / `rules.ts` 规则 CRUD）+ `server/privacy.ts`（12 端点）+ `store/db.ts` 三表。
- **依赖**：F30（策略/实体）、F18（案件上下文）、F06（出站挂点）。
- **冲突**：① 挂点必须覆盖**所有出站**（prompt 文本、附件、MCP 工具参数、深度研究阶段），漏一处即失效——建议在 `opencode-delegate` 的出站函数单点收口；② 占位符往返要幂等（同一实体跨 turn 一致）；③ 与审批门正交（隐私是数据判断，不是授权）。
- **验收断言**：`probes/probe-p1-privacy.mjs` — ① 含姓名/案号/身份证/手机号的文本出站后被占位化（字节级断言）；② 回填后原文逐字还原；③ 所有出站路径全覆盖（对 4 个出站函数各一条用例）；④ pending 创建→恢复→丢弃状态机；⑤ 规则导入导出幂等。
- **风险**：高（安全面）。**工作量**：L。

### 4.23 F29 脱敏审阅工作台（◐）
- **落点**：新 `runtime/src/redaction/`（`source.ts`/`job.ts`/`review.ts`/`derivative.ts`/`entity.ts`/`docx-normalize.ts`/`pdf-print.ts`/`ocr-sidecar.ts`）+ `server/redaction.ts`（19 端点）+ `store/db.ts` 五表；保留既有 `data-compliance` 为「批量引擎」后端之一。
- **依赖**：F28、F30、F25、F41（UI）、外部 `redaction-ocr` sidecar（需随包分发 + sha256 清单）。
- **冲突**：① 现有 `data-compliance` 的 `desensitize` 模式（`server/data-compliance.ts:588-620`）与工作台是**两条路径**——必须统一为「工作台 = 前置审阅，引擎 = 执行」，否则产物双份；② OCR sidecar 是独立 exe（113MB）+ sha256 校验（缺失即抛错），打包体积与 `packaging` 预算冲突；③ 审阅页面/缩略图是重 UI（依赖 F41）。
- **验收断言**：`probes/probe-p4-redaction.mjs` — ① 源→作业→审阅→确认→终稿全链（含退回重审）；② 页面级决策落 `redaction_review_action` 且可重放；③ 衍生件导出后原文不含实体（抽样字节断言）；④ OCR sidecar 缺失/哈希不符 → 具名报错且作业可停在「待人工」；⑤ 取消/恢复不产生半成品文件。
- **风险**：高。**工作量**：XL。

### 4.24 F30 脱敏策略与实体库（❌）
- **落点**：`store/db.ts` 三表（privacy_context/privacy_rule/privacy_entity）+ `runtime/src/privacy/strategy.ts`（策略编解码/加密/稳定化名映射）。
- **依赖**：无（F28/F29 的上游）。
- **冲突**：稳定化名映射**必须持久化且跨文档一致**（同一人在不同文书里同代号），否则人工审阅会错乱。
- **验收断言**：`probes/probe-p1-strategy.mjs` — ① 同一实体的三次出现映射到同一代号；② 策略导出→删除→导入后映射一致；③ 加密存储（落盘无明文实体）。
- **风险**：中。**工作量**：M。

### 4.25 F31 许可验证（❌）
- **落点**：新 `runtime/src/license/`（`verify.ts` Ed25519 / `fingerprint.ts` 设备指纹 v2 / `clock.ts` 防回拨 / `gate.ts` refreshGate）+ `server/license.ts`（5 端点）。
- **依赖**：F32（设备身份）、F33（账户）。
- **冲突**：① **这是一条产品红线级决策**：主仓 0.3.0 路线图与 `feature-checklist.md:7` 明确把「许可验证」判为「不适用 Kun 版功能面、不列入」；全量移植意味着推翻该裁定——**必须业主书面确认**，否则落地即与现行验收基线冲突；② 设备指纹采集（注册表 MachineGuid / 主板序列 / SID）涉及隐私与杀软误报，需安全审计（对应 ROADMAP B10）；③ 许可门禁挂点与 `ensureAiAllowed` 同源，早于 turn 创建。
- **验收断言**：`probes/probe-p5-license.mjs` — ① 合法签名 → active；② 篡改 payload/签名 → 具名拒绝；③ 回拨系统时钟 → 仍按 last_seen 判 expired；④ 服务端吊销标记 → 强制 inactive；⑤ 无许可时 AI 入口拒绝且错误码稳定。
- **风险**：高（产品/合规/隐私三重）。**工作量**：L。

### 4.26 F32 设备身份与托管凭证（❌）
- **落点**：新 `runtime/src/identity/`（密钥对生成/加密落盘/`signSession`）+ `server/identity.ts`。
- **依赖**：F34（加密存储）。
- **冲突**：① 依赖 macOS Keychain / Windows DPAPI 类能力——**runtime 是 Node 进程无 Electron `safeStorage`**，需另行实现 OS 密钥库封装（这是与 opencode 版架构差异最硬的一处）；② 托管 AI 凭证与会话 token 的生命周期要与 lease（F01）协同。
- **验收断言**：`probes/probe-p5-identity.mjs` — ① 密钥首次生成后稳定（重启不变）；② 私钥落盘为密文（正则/熵断言）；③ `signSession` 输出可被对应公钥验证；④ 密钥缺失时降级为「未托管」具名态。
- **风险**：高。**工作量**：L。

### 4.27 F33 账户与积分（❌）
- **落点**：新 `runtime/src/account/`（登录态/套餐/积分/结算刷新）+ `server/account.ts`（9 端点）+ `ai-failure` 402 联动（F09）。
- **依赖**：F32、F34、F09。
- **冲突**：① 需要托管服务（现无）；② 账户态与「自填 API Key」模式并存（主仓 K2 现状），两者切换必须不动 thread 语义；③ 积分不足话术与 402 分类要统一（F09）。
- **验收断言**：`probes/probe-p5-account.mjs` — ① 未配置托管 → 端点返回 `account_unavailable` 具名态；② 套餐/积分读取与 402 话术一致；③ 登出后 AI 入口按「自填 key」模式继续可用。
- **风险**：中（缺服务，代码面可先就绪）。**工作量**：M。

### 4.28 F34 凭据保险箱（❌）
- **落点**：新 `runtime/src/secrets/`（加密存储 + secret 引用解析 `{env:X}`/`{secret:id}`）+ `server/secrets.ts`（`settings:secrets:*`、`settings:provider:*`）+ 变更后触发 `opencode.json` 重写 + sidecar idle 重启（F01）。
- **依赖**：F01、F32。
- **冲突**：① 主仓现行是纯 env（`serve-entry.ts`）——引入保险箱必须**保留 env 优先/可覆盖**语义，否则破坏现有部署与探针；② secret 变更触发重启会打断在跑 turn → 必须走 lease；③ keychain 预检（opencode 版 macOS 原生模块）在 Windows 主战场可直接降级为 no-op，但需具名说明。
- **验收断言**：`probes/probe-p5-secrets.mjs` — ① 写入→读取→重启后仍可读；② 落盘密文（明文扫描零命中）；③ 变更触发配置重写且旧 endpoint 失效后自动重建；④ env 存在时 env 优先；⑤ 日志/诊断零明文。
- **风险**：高（安全面）。**工作量**：L。

### 4.29 F37 微信律师域联动（◐）
- **落点**：不改壳通道；在 `runtime/src/im/` 增加「IM 入站 → 案件/日程/待办」映射服务（`channel_action` JSON 协议改名 + 三条意图：list_cases / create_task / create_schedule）+ 隐私审计场景。
- **依赖**：F18、F22、F28。
- **冲突**：① 壳的 IM 链路（`archaeology/01:271-282`）只依赖 4 个 runtime 端点——新联动必须**继续走这 4 个端点**，不得让壳直连新端点；② 协议名里的旧品牌词必须改写（`M3` 零旧名）；③ 「只生成草稿不直接写入」的语义要保留。
- **验收断言**：`probes/probe-p5-im-link.mjs` — ① 文本「今天有什么日程」→ 返回列表（不建单）；② 「周五前完成庭前准备」→ 生成待确认草稿；③ 草稿确认后才落库；④ 隐私审计场景触发（有审计行）。
- **风险**：中。**工作量**：M。

### 4.30 F39 离线模式（❌）
- **落点**：新 `runtime/src/net/airplane.ts`（开关 + `assertOutboundAllowed`）+ `server/airplane.ts`（get/set）+ 所有出站函数单点接入。
- **依赖**：F28（同属出站收口）。
- **冲突**：开启后必须 abort 在跑 turn（与 interrupt 语义一致），且 IM 联动/更新检查一并停摆——要有具名状态回报，不能静默。
- **验收断言**：`probes/probe-p5-airplane.mjs` — ① 开启 → 在跑 turn 收到 `turn_aborted`；② 新 turn 立即拒绝（具名错误码）；③ 所有出站函数（含 MCP/更新/研究）被拦截（逐函数用例）；④ 关闭后恢复正常。
- **风险**：中。**工作量**：M。

### 4.31 F40 诊断包与引导（◐）
- **落点**：`runtime/src/support/`（诊断包：日志尾部 + 环境 + 版本 + DB 状态 + 配置指纹，**禁含凭据/案件正文**）+ `server/support.ts`；引导状态机并入壳。
- **依赖**：F34（凭据脱敏）。
- **冲突**：与壳既有 `error-report`（token 置空）职责重叠——诊断包走本地文件导出，不上报。
- **验收断言**：`probes/probe-p5-support.mjs` — ① 导出包内明文扫描零凭据；② 案件正文/姓名不出现；③ 版本/DB 状态字段完整；④ 大小为可预期上限。
- **风险**：低。**工作量**：S。

### 4.32 F41 壳 UI 与 M1 冲突（❌）
- **落点**：壳（`out/**` 禁止改则只能**新增**页面/路由/IPC 代理）——新增 9 个页面族（案件/客户/文书/日程/证据/法规库/脱敏审阅/账户许可/Skill 编辑）+ `runtime:request` 白名单扩端点（`archaeology/01:66` 的 `ENDPOINTS` 表）。
- **依赖**：F18-F22、F29、F33。
- **冲突**：① **`M1 UI 不变` 与全量移植直接冲突**：新增页面必然改壳产物与渲染端，需业主重新裁定 M1 口径（建议改为「既有页面零改动 + 新页面增量」并更新 `docs/VERIFICATION.md` 组装对账基线）；② 壳 bundle 禁改 vs 必须加 IPC → 只能走「壳源码在仓外/不在本仓」的现实路径，本仓只能产出 runtime 端点 + 契约文档，UI 施工须另立工单（**UNKNOWN：壳源码是否在本仓可施工，见 §6**）。
- **验收断言**：`probes/probe-p5-ui-contract.mjs` — ① 新页面消费的每个端点均存在于 `ENDPOINTS` 白名单；② 组装对账（`docs/VERIFICATION.md` §2）零结构漂移或按新基线记账；③ 既有页面截图零差异（视觉回归）。
- **风险**：极高（红线冲突 + 跨仓施工）。**工作量**：XL。

### 4.33 F44 后台运行与系统托盘（❌）
- **落点**：**壳层**（Tray 创建/菜单/关窗分支/偏好在 `app-preferences.json`）；runtime 侧无需改动，只产出契约（`app:preferences:get/set`）。壳不可施工时（U1）本节降级为壳侧工单。
- **依赖**：无硬依赖；但与 F37 强相关——**托盘常驻是「微信助手保持在线」的前提**。
- **冲突**：① 偏好键须并入主仓壳既有 `settings:get/set`，不另立文件（否则两套偏好打架）；② 「关窗后台」改变 runtime 生命周期预期（壳退出会 SIGTERM runtime），必须明确「后台态 runtime 是否保活」——建议保活并与 L5 watchdog 的 15s×3 探测共存；③ 托盘常驻增加进程/端口占用，与 `L5` 自愈链、`F01` sidecar 端口探测互相影响。
- **验收断言**：`probes/probe-p5-tray.mjs` — ① 关窗选后台 → 进程存活 + 托盘存在 + 窗口可还原；② 偏好落盘重启后保持；③ 关托盘 → 进程退出且 runtime 被收敛（无孤儿）；④ 后台态微信通道仍收发（与 E5 联动断言）。
- **风险**：中（壳施工依赖 + 生命周期语义）。**工作量**：S（壳内实现）／如壳不可施工则随 F41 一并 XL。

### 4.34 F45 提供商目录与本机模型（◐）
- **落点**：新 `runtime/src/model/catalog.ts`（27 家常量 + `local` 组 + 模型清单）+ `server/providers.ts`（`providers:list/added/custom/models` 拉取）+ `server/model-face.ts` 回显合并。本机模型走 `compatBaseURL` 直连 `127.0.0.1:*`，**无 key**。
- **依赖**：F34（凭据）、F02（provider 段写 `opencode.json`）、既有 A3/K1 模型面（`server/model-face.ts:21-58`）。
- **冲突**：① 主仓 `opencode.json` 目前只声明**一个** provider（`opencode-runtime.ts:241-265`），27 家目录要落到**多 provider 段**——这与 B7 的「同 provider 多 models 条目」是不同层，须新增生成逻辑而不是复用；② 本机模型无凭据 → `apiKey: "{env:...}"` 不能为空，需允许无鉴权 provider（1.19.5 是否接受缺省 `apiKey` 必须实测，**U5 同类风险**）；③ 目录里只准出现 `envKey` **名字**，禁止任何密钥值。
- **验收断言**：`probes/probe-p1-provider-catalog.mjs` — ① 目录可列且分组正确（11/14/2 家）；② 选中 `local` → `opencode.json` 出现对应 provider 且 `baseURL` 指向 127.0.0.1、无 key 字段；③ 一键拉取模型列表在本机服务离线时**具名失败**不崩；④ 切 provider 后 `/v1/runtime/info` 回显一致（FIX-15 两面一致守卫延续）。
- **风险**：中（多 provider 生成 + 无鉴权 provider 实测）。**工作量**：M。

---

## 5. 排期建议（6 批 + 依赖图）

| 批次 | 主题 | 覆盖缺口 | 依赖 | DoD 一句话 | 量级 |
|---|---|---|---|---|---|
| **P0** | 委托层补齐（地基） | F01 F03 F04 F07 F09 F10 | 无 | 内核委托面与 opencode 版行为等价：lease/env/agent 提示词/结构化输出/重试/任务恢复六项各有专门探针全绿，且 `probe-regress-event-shape` 零回归。 | L |
| **P1** | 数据与信任地基 | F23 F28 F30 F31 F32 F33 F34 F45（F31/F33 需业主裁定） | P0 | 审计链、隐私网关、脱敏策略、设备身份、凭据保险箱、提供商目录/本机模型、许可/账户各面就位并全绿；所有落盘密文断言与「无鉴权本机 provider」断言通过。 | XL |
| **P2** | 业务域主干 | F18 F19 F20 F21 F22 F24 | P1 | 案件—客户—文书—证据—日程—导入六域端点全通且级联/越界/幂等断言全绿。 | XL |
| **P3** | 法律数据与工具面 | F11 F12 F13 F14 F15 F16 F17 | P1（F12/F13 需 P2 表；F11/F17 可并行） | 本地法规库 + 第一方 6 MCP/24 工具 + 第三方三家目录 + 检索/引文/深研全链可跑，24 工具逐工具断言绿。 | XL |
| **P4** | 脱敏与文档 | F29 F25 F26 F27（补齐面） | P1、P2 | 脱敏审阅工作台全链（源→作业→审阅→终稿→导出）与多格式解析保真度断言全绿。 | XL |
| **P5** | 壳 UI 与终验 | F37 F39 F40 F41 F44 F42（回归） | P2、P3、P4 | 9 个新页面族 + 托盘后台运行按 `M1 新口径` 组装对账零漂移、既有页面视觉零差异、全量探针 + `tools/verify.ps1 -TestRun` 全绿并重出产物。 | XL |

**依赖图（→ 表示前置）**

```
P0(F01,F03,F04,F07,F09,F10)
   └→ P1(F23,F28,F30,F31,F32,F33,F34)
        ├→ P2(F18→F19,F21 / F18→F20 / F18→F22 / F18+F25→F24)
        ├→ P3(F11→F14→F17 / F11+F12+F13→F15 / F12+F13+F16)
        └→ P4(F29←F28,F30,F25 / F25独立)
                 └→ P5(F41←P2,P3,P4 / F37←F18,F22,F28 / F39←F28 / F40)
```

**关键路径**：P0 → P1 → P2 → P5（F41）。**可并行**：P2 ∥ P3 ∥ P4（P4 的 F25 可与 P2 同时开）。**必须先解的决策**：F31/F33（是否需要许可与账户——推翻现行 `feature-checklist.md:7` 裁定）、F41（M1 口径重定义 + 壳可施工性）。这两项不裁决，P1/P5 无法收口。

---

## 6. 证据与未知项

### 6.1 证据基线说明

- 主仓证据取 **工作树现态**，非 HEAD 提交内容。取证时 `git status --porcelain` 显示 **6 个已修改 + 4 个未跟踪**（`runtime/src/delegate/opencode-delegate.ts`、`runtime/src/server/tool-allowlist.ts`、`docs/spec-shim-runtime.md`、`probes/probe-b9-consistency.mjs`、`tools/verify.ps1`、`tools/integrity-hashes.txt` 为 M；`README.md`、`docs/HANDOFF.md`、`docs/NEXT-SESSION-*.md` 为 ??）。本报告引用行号以工作树为准；若需与提交态对表，应另跑一次 diff。
- opencode 版证据取 `internal-archive-orig-brand/pristine-tree-snapshot/`（原品牌原版树）。交付树 `runtime/`（channel.exe 运行时）与 `build/app-dir/`（换皮后）为同一份 `dist-electron` 的**换皮产物**（`docs/archaeology/04:98-103`：纯文本替换 1157 处 / 36 文件，业务逻辑零改动），故以 pristine 树为证据源、行号与 bundle 内标记（`// electron/xxx.ts`）一致。
- 所有 `dist-electron/*.js` 为 esbuild bundle：行号 = 该 bundle 内行号，`// electron/<mod>.ts` 注释行为模块边界锚（本报告大量使用该锚定位）。
- 未运行：被分析仓任何脚本/二进制、主仓构建、`tsc`、探针、git 写操作。**未复制任何文件**。报告内无 KEY/凭据原文（`ops-config.json` 的托管域与 `app-update.yml` 的占位域均只作定性描述）。
- 证据分级：**A** = 代码实证（参照仓/主仓文件逐行读取、`CREATE TABLE`/常量/端点/通道计数）；**B** = 业主材料（2026-11-16 提供的 v0.1.1–v0.4.2 更新历史，仅作「候选清单」，逐条回代码确认后才入账）；**C** = 未知（进 §6.2）。F44/F45 = B 级触发 + A 级代码确认。
- 版本基线（业主提供更新历史）：**channel v0.4.2（2026-10-24）为该线最后一个版本**，与 `pristine-tree-snapshot/package.json` 的 `version: 0.4.2` 一致；Juscite v0.1.0 即该快照的品牌换皮。故「全量」边界 = v0.4.2 快照，N=45 稳定。历史另有 v0.1.1–v0.4.0 共 13 个版本记录，仅用于补遗与细节校准，**未逐版回归**。
- 壳侧探测（2026-11-16 新增取证手段）：Node 只读读取 `packaging/out/app-dir/resources/app.asar` 全文（latin1 解码）做**正负控字符串探测**——8 个正控（`runtime:sse:start`/`data-compliance:status`/`skill:list`/`settings:get`/`workspace:pick-directory`/`learning-iteration:status`/`gui:update-check`/`claw:task:run`）**全部 HIT**（证明读取有效）；18 个候选（`laws:search`/`cases:list`/`redaction:job`/`privacy:preflight`/`account:profile`/`docs:versions`/`clients:list`/`evidence:tag`/`audit:append`/`audit:list`/`mcp:center`/`chats:new`/`conflict:check`/`parties:list`/`onboarding:get`/`weixin:login:start`/`runInBackground`）**全部 MISS**——F18/F19/F20/F21/F23/F28/F29/F31/F33/F41/F44 的「主仓确证无实现」由此从「runtime 无代码」推断升级为**壳产物 + runtime 双侧证据**。`Tray(` 为子串命中且归属未定 → U13。
- 参照仓有**两个目录，是同一份交付的两种形态**（2026-11-16 实测；先前"两个历史现场"的判断已按实测修正）。关键哈希：`build/app-dir/resources/app.asar` 两边**逐字节相同**（91,540,232 B / `537946d0…`）；`runtime/resources/app.asar` 也相同（92,063,763 B / `3cdae21…`，mtime 2026-10-24 20:44 = 原版安装树未动）。**427 MB 的目录差全部来自 `组员跑路前作品/source/`**（448.5 MB = `dist` 26.7 + `dist-electron` 16.6 + `node_modules` 125.1 + `resources-extras` 280.1（两个 exe 各一份）），减去版独有的工作残留（`assets/` 2.9 MB、`.eb-cache` 15.4 MB、`rcedit-tmp` 2.4 MB、调试 ps1/截图）。**应用代码零差异** → 45 项清单与全部行号不受影响；`source/` 是唯一带可复现布局的松散源码树（版只有 asar，无松散 `dist-electron`），故它反而是更完整的取证源，但本次证据仍取 pristine（未被换皮污染）。
- **安装包哈希差异已定位为打包非确定性（A 级实测）**：同一 `app.asar` 在两边各打一次 NSIS → `7d3f2e25…`（309,211,604 B）与 `d5327385…`（309,211,631 B）；mtime 显示前者 **2026-11-16 22:38**（今日重打：`source/dist-electron/main.js` 22:26、`app.asar` 22:27），后者 **2026-11-14 09:17**。结论：**installer 哈希不能当内容指纹**（同内容可产出不同哈希），交付锚点应改为 `app.asar` 字节或 `app-dir` 文件集。另注：该目录 mtime 落在本次会话时间窗内（22:26–22:38），说明**环境里有另一进程在动这些参照目录**，取证需按哈希而非按"目录名+版本号"。
- **数据目录冲突（新增风险，来自两个现场的运维文档）**：两现场均声明应用数据目录 `%APPDATA%\Juscite`、安装位置 `%LOCALAPPDATA%\Programs\Juscite`、appId 家族 `com.laubeing-droid.juscite*`；主仓 0.2.0/0.3.0 沿用同一产品名 → **同机装过 0.1.0 时数据目录重叠**，与主仓红线 `M2 数据全新（旧数据不迁移不读取）` 正面冲突（`组员现场 VERIFICATION.md:32` 载 0.1.0 会在该目录创建 `legal-data`/`opencode`/`IndexedDB`/`Local Storage` 等子系统目录）。移植业务域（F11/F18/F20/F21/F29）前必须先定"新数据目录名"或"子目录隔离"。
- 计数口径：**45 项** = 第 2 节表内 F01-F45（连续无跳号）；✅10 ◐14 ❌20 ➖1 与第 3 节逐行一致，可机检。

### 6.2 UNKNOWN 清单（缺什么证据）

| # | 未知项 | 为什么是 UNKNOWN | 需要什么证据 |
|---|---|---|---|
| U1 | **壳源码是否在本仓可施工** | 本仓 `packaging/out/` 只有打包产物（`resources/app.asar` 171MB）与 `app.asar.unpacked/juscite/dist`；无壳源码目录（`out/main/index.cjs` 等只出现在 `docs/archaeology/01` 的仓外路径描述里）。F41 的落点因此无法在本仓确证。 | 壳源码仓位置 + 其构建链（`package.json`/`out/` 生成命令）；或业主确认「壳只在另一仓施工」。 |
| U2 | **`M1 UI 不变` 是否仍有效** | 全量移植 9 个新页面族必然改壳产物。现行红线见 `docs/feature-checklist.md:132`（M1），但未见针对「新增功能域」的例外裁定。 | 业主对 M1 的新口径（建议：既有页面零改动 + 新页面增量），以及 `docs/VERIFICATION.md` 组装对账基线的重锚授权。 |
| U3 | **许可/账户是否纳入范围** | `docs/feature-checklist.md:7` 明确「opencode 系独有功能如许可验证/案件工作台…不列入」；业主要求「全量，不许部分移」，二者冲突。本报告按「全量」判为 ❌ 并给方案，但**未获授权**。 | 业主明确裁定（含：许可服务端是否仍存在、吊销/设备指纹采集的合规意见）。 |
| U4 | **托管服务端可用性** | opencode 版的法规库更新、许可、账户、托管 AI 凭证都依赖同一托管域（`ops-config.json`）。该服务当前是否在线、接口契约是否仍兼容，本报告无法验证（未联网探测、不执行任何外连）。 | 托管方接口文档/存活证明；或裁定「先做本地降级路径」。 |
| U5 | **结构化输出在 1.19.5 的真实行为** | 主仓无 `json_schema` 使用先例；opencode 版基于 1.18.31。`docs/archaeology/03:95-107` 已列 12 项核对表但未实测。 | 1.19.5 上 `prompt_async` + `format:{type:'json_schema'}` 的实测记录（一次成功 + 一次 schema 违约）。 |
| U6 | **`opencode.db` schema 在 1.19.5 的稳定性** | F10 要只读该库的 `session/message/part` 三表与 `json_extract` 路径；主仓未使用该库。 | 一份 1.19.5 的 `opencode.db` 表结构导出（`.schema`）+ 内核升级策略说明（是否有迁移承诺）。 |
| U7 | **redaction-ocr sidecar 的来源与可分发许可** | 该 exe（113MB）是 opencode 版随包二进制，`redaction-ocr.sha256` 仅给哈希；其上游项目、许可证、是否可被主仓重新分发，归档内无证据。 | 上游项目与许可证文件；或裁定「改用现有 OCR 链（tesseract/paddleocr）」而不引入该 exe。 |
| U8 | **`data-compliance` 与脱敏工作台的功能重叠边界** | 主仓已有 Python 引擎（审阅+脱敏两种 product_type），opencode 版有独立工作台；两者产物格式/字段是否可互通，未见对照。 | 一次产物对照（同一样本两份输出 diff）+ 引擎侧字段契约。 |
| U9 | **F37 微信联动的壳侧现状** | 壳有 iLink bridge（`archaeology/01:292`），但「收信→建待办/日程」这一层在壳内是否已有残留实现，本仓看不到壳源码（同 U1）。 | 壳源码或运行态 IPC 抓包证据。 |
| U10 | **45 项编号之外的隐性功能** | 盘点边界 = 198 条 IPC 通道 + 25 个 bundle 模块 + 10 个 agent md + 业主提供的 14 条版本记录。**已部分覆盖**：更新历史补遗出 F44/F45 并校准 8 处细节；**仍未覆盖**：渲染端 735KB 单包内未暴露 IPC 的纯前端功能（引导动画、快捷键、主题微调、空状态文案等）未逐页核对。 | 渲染端路由/组件清单（或视觉走查记录）。 |
| U11 | **2 个未在清单中的机制**：`legalResearchRecord` 台账的完整字段、`airplane` 在 MCP 工具调用链上的覆盖完整性 | 仅在模块级确认存在，未逐字段/逐路径核。 | `legalResearchRecord.ts` 字段表 + 出站函数调用图。 |
| U12 | **主仓 `feature-checklist` 与实现的最新一致性** | 清单统计行（`feature-checklist.md:141`）自述「✔47/◆7/◉4」并称以机检计数为准；本报告按代码现态判定，未复跑 `probe-b9-consistency`，故不引用该三元组作为对照依据。 | 复跑 `probes/probe-b9-consistency.mjs`（113 checks）与 `probes/probe-b9-verify.mjs` 的当轮输出。 |
| U13 | **壳是否已有系统托盘**（F44 的 ❌ 强度） | `runInBackground` 在壳 asar 中确定 MISS；`Tray(` 有子串命中但无法判定是应用托盘还是第三方代码内的同名片段（asar 内 `node_modules` 也在扫描面内）。 | 壳源码，或运行态证据（关窗后进程存活 + 托盘图标截图/`Shell_NotifyIcon` 抓包）。若有托盘则 F44 由 ❌ 降为 ◐（仅缺 `runInBackground` 偏好与退出分支）。 |
| U14 | **更新历史的证据强度** | v0.1.1–v0.4.2 共 14 条版本记录属 **B 级**（业主材料）；其中「修复启动端口占用失败」「修复编辑文档后脱敏状态不同步」「修复中文用户名/长路径脱敏失败」等条目只能**间接佐证**对应实现存在，不能当现行快照的行为断言。 | 若要升为 A 级：给出对应版本的安装包或 diff；否则本报告一律按「v0.4.2 快照代码」为准，历史只用于补遗与风险提示。 |
| U15 | **两个 0.1.0 目录以哪份为交付正本** | **已大部分关闭**：`app.asar` 两边逐字节相同、installer 差异定位为重打包非确定性（§6.1 实测）。仍未知：业主是否以某一份 installer 为对外正本（两份 `VERIFICATION.md` 各记一个哈希），以及 `appId` 记载不一致（`com.laubeing-droid.juscite.desktop` vs `archaeology/04:49` 的 `com.laubeing-droid.juscite`）。 | 业主指明正本；`appId` 以实机注册表卸载键为准；交付锚点建议改用 `app.asar` 字节哈希。 |

---

*报告完。唯一写入文件：`juscite/docs/port-analysis-opencode-20261116.md`。未 commit。*
